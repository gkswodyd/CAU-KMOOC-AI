// 내레이션: 구간에 녹음 파일(segment.audio)이 있으면 그 파일을, 없으면 기기의 한국어 TTS를 사용
// TTS는 문장 단위로 읽고, 강의 진행(게임 시계)이 읽는 속도에 맞춰 따라가도록 진행 상황을 알려준다.

const hasTTS = "speechSynthesis" in window;

export const splitSentences = (text) => text.split(/(?<=[.?!])\s+/).filter(Boolean);

// 우선순위: Edge "Natural" > 기기 내장(local) 음성 > 네트워크 음성(Google 등, 끊김이 잦음)
const rank = (v) => (/natural|neural/i.test(v.name) ? 4 : 0) + (v.localService ? 2 : 0) - (/google/i.test(v.name) ? 1 : 0);

export function koreanVoices() {
  if (!hasTTS) return [];
  return speechSynthesis
    .getVoices()
    .filter((v) => v.lang.toLowerCase().replace("_", "-").startsWith("ko"))
    .sort((a, b) => rank(b) - rank(a));
}

export class Narrator {
  constructor() {
    this.enabled = true;
    this.rate = 1;
    this.voiceName = "";
    this.audio = new Audio();
    this.audio.preload = "auto";
    this.token = 0;
    this.speaking = null; // TTS로 읽는 중이면 { seg, index }
    this.onSentence = () => {}; // (seg, index) 문장 읽기 시작
    this.onDone = () => {}; // (seg) 구간 내레이션 끝
  }

  // TTS가 강의 진행을 이끄는 중인지 (녹음 파일·음성 끔·TTS 미지원이면 시계 기준)
  leads(seg) {
    return this.enabled && hasTTS && !seg.audio && koreanVoices().length > 0;
  }

  play(seg, index = 0) {
    this.stop();
    if (!this.enabled) return;
    if (seg.audio) return this._playAudio(seg, index);
    if (this.leads(seg)) this._speak(seg, index);
  }

  _playAudio(seg, index) {
    const a = this.audio;
    const sentences = splitSentences(seg.narration);
    const frac = sentences.slice(0, index).join(" ").length / seg.narration.length;
    const start = () => {
      a.currentTime = Math.min(a.duration - 0.05, frac * a.duration) || 0;
      a.playbackRate = this.rate;
      a.play().catch(() => {});
    };
    if (!a.src.endsWith(seg.audio)) {
      a.src = seg.audio;
      a.onloadedmetadata = start;
    } else if (a.readyState >= 1) start();
    else a.onloadedmetadata = start;
  }

  _speak(seg, index) {
    const sentences = splitSentences(seg.narration);
    const voice = koreanVoices().find((v) => v.name === this.voiceName) || koreanVoices()[0];
    const token = this.token;
    let i = index;
    let watchdog;

    const next = () => {
      clearTimeout(watchdog);
      if (token !== this.token) return;
      if (i >= sentences.length) {
        this.speaking = null;
        return this.onDone(seg);
      }
      const idx = i++;
      const text = sentences[idx];
      const u = new SpeechSynthesisUtterance(text);
      u.lang = "ko-KR";
      u.rate = Math.min(2, this.rate);
      if (voice) u.voice = voice;
      let advanced = false;
      const go = () => {
        if (advanced) return;
        advanced = true;
        next();
      };
      u.onend = go;
      u.onerror = go;
      // 음성이 멈춰도 강의가 멈추지 않게: 3초 안에 시작하지 않거나, 예상 시간을 한참 넘기면 다음 문장으로
      const expected = (text.length / (7 * Math.min(2, this.rate))) * 1000;
      const skip = () => {
        speechSynthesis.cancel();
        go();
      };
      watchdog = setTimeout(skip, 3000);
      u.onstart = () => {
        clearTimeout(watchdog);
        watchdog = setTimeout(skip, expected * 1.6 + 1500);
      };
      this.speaking = { seg, index: idx };
      this.onSentence(seg, idx);
      speechSynthesis.speak(u);
    };
    next();
  }

  stop() {
    this.token++;
    this.speaking = null;
    if (hasTTS) speechSynthesis.cancel();
    this.audio.pause();
  }
}
