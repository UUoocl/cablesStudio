#import <AppKit/AppKit.h>
#import <Foundation/Foundation.h>

#include "SpeechBridge.h"

#include <arpa/inet.h>
#include <errno.h>
#include <mutex>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <signal.h>
#include <string>
#include <sys/socket.h>
#include <thread>
#include <unistd.h>

namespace
{
    int g_sock = -1;
    std::mutex g_sendMutex;
    SpeechBridge::Handle g_engine = nullptr;
    pid_t g_parentPid = 0;

    void sendJsonObject(NSDictionary* dict)
    {
        @autoreleasepool
        {
            if (!dict) return;
            NSError* err = nil;
            NSData* jsonData = [NSJSONSerialization dataWithJSONObject:dict options:0 error:&err];
            if (!jsonData || err) return;

            NSMutableData* line = [NSMutableData dataWithData:jsonData];
            const char nl = '\n';
            [line appendBytes:&nl length:1];

            std::lock_guard<std::mutex> lock(g_sendMutex);
            if (g_sock < 0) return;

            const uint8_t* bytes = (const uint8_t*)line.bytes;
            size_t total = (size_t)line.length;
            size_t sent = 0;
            while (sent < total)
            {
                ssize_t n = send(g_sock, bytes + sent, total - sent, 0);
                if (n <= 0)
                    break;
                sent += (size_t)n;
            }
        }
    }

    void sendDevicesList(const std::vector<SpeechAudioDevice>& devices)
    {
        @autoreleasepool
        {
            NSMutableArray* arr = [NSMutableArray arrayWithCapacity:devices.size()];
            for (const auto& d : devices)
            {
                NSString* name = [NSString stringWithUTF8String:d.name.c_str()] ?: @"Unknown";
                NSString* uid = [NSString stringWithUTF8String:d.uid.c_str()] ?: @"Default";
                [arr addObject:@{ @"name": name, @"id": uid }];
            }
            sendJsonObject(@{ @"type": @"devices", @"devices": arr });
        }
    }

    void shutdownAndExit()
    {
        if (g_engine)
        {
            SpeechBridge::destroy(g_engine);
            g_engine = nullptr;
        }
        {
            std::lock_guard<std::mutex> lock(g_sendMutex);
            if (g_sock >= 0)
            {
                close(g_sock);
                g_sock = -1;
            }
        }
        dispatch_async(dispatch_get_main_queue(), ^{
            [NSApp terminate:nil];
        });
    }

    void handleCommandLine(NSString* line)
    {
        @autoreleasepool
        {
            NSData* data = [line dataUsingEncoding:NSUTF8StringEncoding];
            if (!data) return;
            NSError* err = nil;
            id obj = [NSJSONSerialization JSONObjectWithData:data options:0 error:&err];
            if (![obj isKindOfClass:[NSDictionary class]] || err) return;

            NSDictionary* msg = (NSDictionary*)obj;
            NSString* cmd = msg[@"cmd"];
            if (![cmd isKindOfClass:[NSString class]]) return;

            dispatch_async(dispatch_get_main_queue(), ^{
                if (!g_engine) return;

                if ([cmd isEqualToString:@"start"])
                {
                    NSString* locale = [msg[@"locale"] isKindOfClass:[NSString class]] ? msg[@"locale"] : @"en-US";
                    NSString* device = [msg[@"device"] isKindOfClass:[NSString class]] ? msg[@"device"] : @"Default";
                    double silenceDur = [msg[@"silenceDuration"] respondsToSelector:@selector(doubleValue)] ? [msg[@"silenceDuration"] doubleValue] : 1.5;
                    bool continuous = [msg[@"continuous"] respondsToSelector:@selector(boolValue)] ? [msg[@"continuous"] boolValue] : true;
                    SpeechBridge::start(g_engine, [locale UTF8String], [device UTF8String], silenceDur, continuous);
                }
                else if ([cmd isEqualToString:@"stop"])
                {
                    SpeechBridge::stop(g_engine);
                }
                else if ([cmd isEqualToString:@"setLocale"])
                {
                    NSString* locale = [msg[@"locale"] isKindOfClass:[NSString class]] ? msg[@"locale"] : @"en-US";
                    SpeechBridge::setLocale(g_engine, [locale UTF8String]);
                }
                else if ([cmd isEqualToString:@"setAudioDevice"])
                {
                    NSString* device = [msg[@"device"] isKindOfClass:[NSString class]] ? msg[@"device"] : @"Default";
                    SpeechBridge::setAudioDevice(g_engine, [device UTF8String]);
                }
                else if ([cmd isEqualToString:@"setSilenceDuration"])
                {
                    double seconds = [msg[@"seconds"] respondsToSelector:@selector(doubleValue)] ? [msg[@"seconds"] doubleValue] : 1.5;
                    SpeechBridge::setSilenceDuration(g_engine, seconds);
                }
                else if ([cmd isEqualToString:@"setContinuous"])
                {
                    bool continuous = [msg[@"continuous"] respondsToSelector:@selector(boolValue)] ? [msg[@"continuous"] boolValue] : true;
                    SpeechBridge::setContinuous(g_engine, continuous);
                }
                else if ([cmd isEqualToString:@"reset"])
                {
                    SpeechBridge::reset(g_engine);
                }
                else if ([cmd isEqualToString:@"refreshDevices"])
                {
                    sendDevicesList(SpeechBridge::getInputDevices());
                }
                else if ([cmd isEqualToString:@"quit"])
                {
                    shutdownAndExit();
                }
            });
        }
    }

    int connectLoopback(int port)
    {
        int sock = socket(AF_INET, SOCK_STREAM, 0);
        if (sock < 0) return -1;

        int flag = 1;
        setsockopt(sock, IPPROTO_TCP, TCP_NODELAY, &flag, sizeof(flag));
        setsockopt(sock, SOL_SOCKET, SO_NOSIGPIPE, &flag, sizeof(flag));

        sockaddr_in addr {};
        addr.sin_family = AF_INET;
        addr.sin_port = htons((uint16_t)port);
        inet_pton(AF_INET, "127.0.0.1", &addr.sin_addr);

        if (connect(sock, (sockaddr*)&addr, sizeof(addr)) != 0)
        {
            close(sock);
            return -1;
        }
        return sock;
    }
}

int main(int argc, const char* argv[])
{
    @autoreleasepool
    {
        signal(SIGPIPE, SIG_IGN);

        int port = 0;
        NSString* token = @"";
        NSArray<NSString*>* args = [[NSProcessInfo processInfo] arguments];
        for (NSUInteger i = 1; i + 1 < args.count; ++i)
        {
            NSString* key = args[i];
            NSString* val = args[i + 1];
            if ([key isEqualToString:@"--port"])
                port = [val intValue];
            else if ([key isEqualToString:@"--token"])
                token = val;
            else if ([key isEqualToString:@"--parent-pid"])
                g_parentPid = (pid_t)[val intValue];
        }

        if (port <= 0)
            return 1;

        NSApplication* app = [NSApplication sharedApplication];
        [app setActivationPolicy:NSApplicationActivationPolicyAccessory];

        g_sock = connectLoopback(port);
        if (g_sock < 0)
            return 2;

        SpeechCallbacks callbacks;
        callbacks.onTranscription = [](const std::string& text, bool isFinal) {
            @autoreleasepool
            {
                NSString* nsText = [NSString stringWithUTF8String:text.c_str()] ?: @"";
                sendJsonObject(@{
                    @"type": @"transcription",
                    @"text": nsText,
                    @"isFinal": @(isFinal)
                });
            }
        };
        callbacks.onStatus = [](const std::string& status, bool isRunning) {
            @autoreleasepool
            {
                NSString* nsStatus = [NSString stringWithUTF8String:status.c_str()] ?: @"Stopped";
                sendJsonObject(@{
                    @"type": @"status",
                    @"status": nsStatus,
                    @"running": @(isRunning)
                });
            }
        };
        callbacks.onDevicesChanged = [](const std::vector<SpeechAudioDevice>& devices) {
            sendDevicesList(devices);
        };

        g_engine = SpeechBridge::create(callbacks);

        sendJsonObject(@{ @"type": @"auth", @"token": token ?: @"" });
        sendDevicesList(SpeechBridge::getInputDevices());

        // Background socket reader thread
        std::thread readerThread([]() {
            std::string buffer;
            char chunk[4096];
            while (true)
            {
                ssize_t n = recv(g_sock, chunk, sizeof(chunk), 0);
                if (n <= 0)
                    break;

                buffer.append(chunk, (size_t)n);
                size_t pos = 0;
                while ((pos = buffer.find('\n')) != std::string::npos)
                {
                    std::string lineStr = buffer.substr(0, pos);
                    buffer.erase(0, pos + 1);
                    if (!lineStr.empty())
                    {
                        @autoreleasepool
                        {
                            NSString* nsLine = [NSString stringWithUTF8String:lineStr.c_str()];
                            if (nsLine)
                                handleCommandLine(nsLine);
                        }
                    }
                }
            }
            shutdownAndExit();
        });
        readerThread.detach();

        // Watchdog timer for parent process exit
        if (g_parentPid > 0)
        {
            [NSTimer scheduledTimerWithTimeInterval:2.0 repeats:YES block:^(NSTimer* _Nonnull) {
                if (kill(g_parentPid, 0) != 0 && errno == ESRCH)
                    shutdownAndExit();
            }];
        }

        [app run];
        return 0;
    }
}
