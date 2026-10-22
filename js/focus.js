// 집중도 감지
// - 카메라 모드: MediaPipe Face Landmarker로 눈 감김/시선 이탈을 브라우저 안에서만 분석 (영상은 어디에도 전송되지 않음)
// - 카메라 없는 모드: 탭 전환/창 이탈 감지 + 졸음 몬스터 기습(클릭으로 퇴치)

const MP_VERSION = "0.10.14";
const MP_BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}`;
const FACE_MODEL =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";

const EYE_CLOSED_SCORE = 0.55;

export class FocusTracker {
  constructor() {
    this.mode = "none"; // "camera" | "fallback"
    this.state = { face: true, eyesClosed: false, away: false };
    this.landmarker = null;
    this.video = null;
    this.stream = null;
    this.running = false;
    this.lastVideoTime = -1;
    this._onVis = () => this._updateFallback();
    this._onBlur = () => this._updateFallback();
  }

  async startCamera(videoEl) {
    const { FaceLandmarker, FilesetResolver } = await import(`${MP_BASE}/vision_bundle.mjs`);
    const fileset = await FilesetResolver.forVisionTasks(`${MP_BASE}/wasm`);
    this.landmarker = await FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: FACE_MODEL, delegate: "GPU" },
      outputFaceBlendshapes: true,
      runningMode: "VIDEO",
      numFaces: 1,
    });
    this.stream = await navigator.mediaDevices.getUserMedia({ video: { width: 320, height: 240 }, audio: false });
    this.video = videoEl;
    videoEl.srcObject = this.stream;
    await videoEl.play();
    this.mode = "camera";
    this.running = true;
    this._loop();
  }

  startFallback() {
    this.mode = "fallback";
    this.running = true;
    this._updateFallback();
    document.addEventListener("visibilitychange", this._onVis);
    window.addEventListener("blur", this._onBlur);
    window.addEventListener("focus", this._onBlur);
  }

  _updateFallback() {
    // 탭 숨김은 game.js에서 처리하고, 여기서는 창 포커스 이탈만 본다
    this.state.away = !document.hidden && !document.hasFocus();
  }

  _loop() {
    if (!this.running || this.mode !== "camera") return;
    const v = this.video;
    if (v.readyState >= 2 && v.currentTime !== this.lastVideoTime) {
      this.lastVideoTime = v.currentTime;
      const res = this.landmarker.detectForVideo(v, performance.now());
      this._analyze(res);
    }
    requestAnimationFrame(() => this._loop());
  }

  _analyze(res) {
    const lm = res.faceLandmarks?.[0];
    if (!lm) {
      this.state = { face: false, eyesClosed: false, away: true };
      return;
    }
    const cats = res.faceBlendshapes?.[0]?.categories || [];
    const score = (name) => cats.find((c) => c.categoryName === name)?.score ?? 0;
    const blink = (score("eyeBlinkLeft") + score("eyeBlinkRight")) / 2;

    // 고개 방향: 코끝(1)이 양 볼(234, 454) / 이마(10)~턱(152) 사이 어디에 있는지
    const nose = lm[1], l = lm[234], r = lm[454], top = lm[10], chin = lm[152];
    const yaw = (nose.x - l.x) / (r.x - l.x || 1e-6);
    const pitch = (nose.y - top.y) / (chin.y - top.y || 1e-6);
    const away = yaw < 0.22 || yaw > 0.78 || pitch > 0.72 || pitch < 0.3;

    this.state = { face: true, eyesClosed: blink > EYE_CLOSED_SCORE, away };
  }

  stop() {
    this.running = false;
    this.stream?.getTracks().forEach((t) => t.stop());
    document.removeEventListener("visibilitychange", this._onVis);
    window.removeEventListener("blur", this._onBlur);
    window.removeEventListener("focus", this._onBlur);
  }
}
