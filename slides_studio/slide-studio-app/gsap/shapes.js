/**
 * Camera shape SVG path registry (16:9 coordinate space: 0 0 1920 1080).
 * Managed by Ops.Extension.Standalone.SlideStudio.AddCameraShape.
 */
export const CAMERA_SHAPES = {
  "none": "M0,0 H1920 V1080 H0 Z",
  "square": "M420,0 H1500 V1080 H420 Z",
  "circle": "M960,0 C1258.23,0 1500,241.77 1500,540 C1500,838.23 1258.23,1080 960,1080 C661.77,1080 420,838.23 420,540 C420,241.77 661.77,0 960,0 Z",
  "triangle": "M960,40 L1460,1040 L460,1040 Z",
  "hexagon": "M960,20 L1410.33,280 L1410.33,800 L960,1060 L509.67,800 L509.67,280 Z",
  "pill": "M640,160 H1280 A380,380 0 0 1 1660,540 A380,380 0 0 1 1280,920 H640 A380,380 0 0 1 260,540 A380,380 0 0 1 640,160 Z"
};
