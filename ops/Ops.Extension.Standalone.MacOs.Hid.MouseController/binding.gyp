{
  "targets": [
    {
      "target_name": "mouse_controller",
      "sources": [ "mouse_controller.mm" ],
      "link_settings": {
        "libraries": [
          "-framework CoreGraphics",
          "-framework Foundation",
          "-framework ApplicationServices",
          "-framework AppKit"
        ]
      },
      "cflags+": ["-arch x86_64", "-arch arm64"],
      "ldflags+": ["-arch x86_64", "-arch arm64"],
      "xcode_settings": {
        "ARCHS": ["x86_64", "arm64"],
        "OTHER_CPLUSPLUSFLAGS": ["-std=c++17", "-stdlib=libc++"],
        "OTHER_LDFLAGS": [
          "-framework CoreGraphics",
          "-framework Foundation",
          "-framework ApplicationServices",
          "-framework AppKit"
        ],
        "MACOSX_DEPLOYMENT_TARGET": "10.15"
      }
    }
  ]
}
