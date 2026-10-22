// 내레이션: 구간에 녹음 파일(segment.audio)이 있으면 그 파일을, 없으면 기기에서 가장 자연스러운 한국어 TTS를 사용

const hasTTS = "speechSynthesis" in window;

// 자연스러운 음성 우선순위: Edge "Natural"/"Online" > Google > 기타
const rank = (v) => (/natural|neural/i.test(v.name) ? 4 : 0) + (/online/i.test(v.name) ? 2 : 0) + (/google/i.test(v.name) ? 1 : 0);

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
  }

  play(seg, frac = 0) {
    this.stop();
    if (!this.enabled) return;
    if (seg.audio) return this._playAudio(seg, frac);
    if (hasTTS) this._speak(seg, frac);
  }

  _playAudio(seg, frac) {
    const a = this.audio;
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

  // 문장 단위로 끊어 읽기: 긴 문장에서 크롬 음성이 끊기는 문제를 피하고, 문장 사이 자연스러운 쉼을 만든다
  _speak(seg, frac) {
    const sentences = seg.narration.split(/(?<=[.?!])\s+/);
    const startChar = Math.floor(frac * seg.narration.length);
    let pos = 0;
    let i = 0;
    while (i < sentences.length - 1 && pos + sentences[i].length < startChar) pos += sentences[i++].length + 1;
    const voice = koreanVoices().find((v) => v.name === this.voiceName) || koreanVoices()[0];
    const token = this.token;
    const next = () => {
      if (token !== this.token || i >= sentences.length) return;
      const u = new SpeechSynthesisUtterance(sentences[i++]);
      u.lang = "ko-KR";
      u.rate = Math.min(2, this.rate);
      u.pitch = 1;
      if (voice) u.voice = voice;
      u.onend = next;
      speechSynthesis.speak(u);
    };
    next();
  }

  stop() {
    this.token++;
    if (hasTTS) speechSynthesis.cancel();
    this.audio.pause();
  }
}
