// Webcam and screen sharing for proctored exams.
//
// The streams live here, outside React, so they survive moving from the lobby to the exam screen.
// Pictures are small JPEGs taken at random moments; no video is ever recorded or sent.

let camera = null;
let screenStream = null;

export const cameraStream = () => (camera && camera.getVideoTracks().some((t) => t.readyState === 'live') ? camera : null);
export const sharedScreen = () => (screenStream && screenStream.getVideoTracks().some((t) => t.readyState === 'live') ? screenStream : null);

export async function startCamera() {
  if (cameraStream()) return camera;
  camera = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' }, audio: false });
  return camera;
}

/** Must be called from a click. Asks for the whole screen (not a window or a tab). */
export async function startScreenShare() {
  if (sharedScreen()) return screenStream;
  screenStream = await navigator.mediaDevices.getDisplayMedia({ video: { displaySurface: 'monitor' }, audio: false });
  const surface = screenStream.getVideoTracks()[0]?.getSettings().displaySurface;
  if (surface && surface !== 'monitor') {
    stopStream(screenStream);
    screenStream = null;
    throw new Error('Please share your entire screen, not a window or a tab.');
  }
  return screenStream;
}

export function stopStream(s) {
  s?.getTracks().forEach((t) => t.stop());
}
export function stopAll() {
  stopStream(camera);
  stopStream(screenStream);
  camera = null;
  screenStream = null;
}

/** One frame from a stream as a JPEG data URL, at most `maxWidth` pixels wide. */
export async function grabFrame(stream, maxWidth, quality) {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;
  try {
    await video.play();
    if (!video.videoWidth) await new Promise((r) => setTimeout(r, 300));
    const scale = Math.min(1, maxWidth / (video.videoWidth || maxWidth));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round((video.videoWidth || 640) * scale);
    canvas.height = Math.round((video.videoHeight || 480) * scale);
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
    return { dataUrl: canvas.toDataURL('image/jpeg', quality), canvas };
  } catch {
    return null;
  } finally {
    video.pause();
    video.srcObject = null;
  }
}

// Face detection runs in the browser with MediaPipe. It is loaded only for exams that use it.
let detector = null;
export function faceDetector() {
  detector ??= (async () => {
    try {
      const { FaceDetector, FilesetResolver } = await import('@mediapipe/tasks-vision');
      const files = await FilesetResolver.forVisionTasks('/mediapipe/wasm');
      return await FaceDetector.createFromOptions(files, {
        baseOptions: { modelAssetPath: '/mediapipe/blaze_face_short_range.tflite' },
        runningMode: 'IMAGE',
        minDetectionConfidence: 0.5,
      });
    } catch (err) {
      console.warn('Face detection is not available on this device:', err);
      return null;
    }
  })();
  return detector;
}

/** How many faces are in the picture, or null if face detection could not run. */
export async function countFaces(canvas) {
  const d = await faceDetector();
  if (!d) return null;
  try {
    return d.detect(canvas).detections.length;
  } catch {
    return null;
  }
}
