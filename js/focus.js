// 집중도 감지
// - 카메라 모드: MediaPipe Face Landmarker로 눈 감김 · 고개 방향 · 눈동자 방향을 브라우저 안에서만 분석
//   (영상은 어디에도 전송되지 않음). 시작 1~2초 동안 '화면 보는 자세'를 기준으로 잡는다.
// - 카메라 없는 모드: 탭 전환/창 이탈 감지 + 졸음 몬스터 기습(클릭으로 퇴치)

const MP_VERSION = "0.10.14";
const MP_BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}`;
const FACE_MODEL =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";

const EYE_CLOSED_SCORE = 0.55;
// 기준 자세 대비 허용 범위 (너무 예민하면 값을 키우고, 둔하면 줄이세요)
const TOL = { yaw: 0.13, pitchDown: 0.08, pitchUp: 0.1, gazeSide: 0.38, gazeDown: 0.42, gazeUp: 0.38 };

export class FocusTracker {
  constructor() {
    this.mode = "none"; // "camera" | "fallback"
    this.state = { face: true, eyesClosed: false, away: false, reason: "", calibrating: false };
    this.base = null; // 평소 화면 보는 자세(고개·눈동자) 기준값
    this.samples = [];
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

  // 처음 몇 초(화면을 보고 있을 때)의 고개 각도·눈동자 위치를 기준으로 삼는다.
  // 카메라가 모니터 위/옆 어디에 있든, 사람마다 자세가 달라도 '평소 화면 보는 자세'에서 벗어나면 이탈.
  _analyze(res) {
    const lm = res.faceLandmarks?.[0];
    if (!lm) {
      this.state = { face: false, eyesClosed: false, away: true, reason: "얼굴이 안 보여요", calibrating: !this.base };
      return;
    }
    const cats = res.faceBlendshapes?.[0]?.categories || [];
    const sc = (name) => cats.find((c) => c.categoryName === name)?.score ?? 0;
    const blink = (sc("eyeBlinkLeft") + sc("eyeBlinkRight")) / 2;

    // 고개 방향: 코끝(1)이 양 볼(234, 454) / 이마(10)~턱(152) 사이 어디에 있는지
    const nose = lm[1], l = lm[234], r = lm[454], top = lm[10], chin = lm[152];
    const f = {
      yaw: (nose.x - l.x) / (r.x - l.x || 1e-6),
      pitch: (nose.y - top.y) / (chin.y - top.y || 1e-6),
      // 눈동자 방향 (양쪽 눈 평균). 좌우는 한쪽 눈의 In + 다른 눈의 Out
      gazeL: (sc("eyeLookOutLeft") + sc("eyeLookInRight")) / 2,
      gazeR: (sc("eyeLookInLeft") + sc("eyeLookOutRight")) / 2,
      gazeDown: (sc("eyeLookDownLeft") + sc("eyeLookDownRight")) / 2,
      gazeUp: (sc("eyeLookUpLeft") + sc("eyeLookUpRight")) / 2,
    };
    const eyesClosed = blink > EYE_CLOSED_SCORE;

    // 기준 잡기: 눈 뜨고 정면 근처를 보는 프레임 약 45개(1~2초) 평균
    if (!this.base) {
      const plausible = !eyesClosed && f.yaw > 0.25 && f.yaw < 0.75 && f.pitch > 0.3 && f.pitch < 0.75;
      if (plausible) this.samples.push(f);
      if (this.samples.length >= 45) {
        this.base = {};
        for (const k of Object.keys(f)) this.base[k] = this.samples.reduce((a, x) => a + x[k], 0) / this.samples.length;
      }
    }
    const b = this.base || { yaw: 0.5, pitch: 0.5, gazeL: 0.1, gazeR: 0.1, gazeDown: 0.2, gazeUp: 0.05 };

    let reason = "";
    if (Math.abs(f.yaw - b.yaw) > TOL.yaw) reason = "고개를 돌렸어요";
    else if (f.pitch - b.pitch > TOL.pitchDown) reason = "고개를 숙였어요 (폰 보는 중?)";
    else if (b.pitch - f.pitch > TOL.pitchUp) reason = "고개를 들었어요";
    else if (f.gazeL - b.gazeL > TOL.gazeSide || f.gazeR - b.gazeR > TOL.gazeSide) reason = "눈동자가 옆을 봐요";
    else if (f.gazeDown - b.gazeDown > TOL.gazeDown) reason = "눈동자가 아래를 봐요";
    else if (f.gazeUp - b.gazeUp > TOL.gazeUp) reason = "눈동자가 위를 봐요";

    this.state = { face: true, eyesClosed, away: !eyesClosed && !!reason, reason: eyesClosed ? "눈을 감았어요" : reason, calibrating: !this.base };
  }

  recalibrate() {
    this.base = null;
    this.samples = [];
  }

  stop() {
    this.running = false;
    this.stream?.getTracks().forEach((t) => t.stop());
    document.removeEventListener("visibilitychange", this._onVis);
    window.removeEventListener("blur", this._onBlur);
    window.removeEventListener("focus", this._onBlur);
  }
}
