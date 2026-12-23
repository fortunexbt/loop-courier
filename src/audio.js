// Everything heard is synthesised here: rain, a bell, the radio, and a beat that adds parts with your streak.
export function createAudio() {
  /** @type {AudioContext | null} */
  let context = null;
  let master;
  let rain;
  let noise;
  let on = false;
  let level = 0;
  let nextStep = 0;
  let step = 0;
  let timer = 0;

  function start() {
    if (context) return;
    const Context = window.AudioContext ?? /** @type {any} */ (window).webkitAudioContext;
    if (!Context) return;
    context = new Context();
    const compressor = context.createDynamicsCompressor();
    master = context.createGain();
    master.gain.value = 0;
    master.connect(compressor).connect(context.destination);
    noise = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
    const data = noise.getChannelData(0);
    let brown = 0;
    for (let index = 0; index < data.length; index += 1) { const white = Math.random() * 2 - 1; brown = (brown + 0.03 * white) / 1.03; data[index] = white * 0.35 + brown * 2; }
    rain = context.createGain();
    rain.gain.value = 0;
    const hiss = context.createBufferSource();
    hiss.buffer = noise;
    hiss.loop = true;
    const band = context.createBiquadFilter();
    band.type = "bandpass";
    band.frequency.value = 2400;
    band.Q.value = 0.35;
    hiss.connect(band).connect(rain).connect(master);
    hiss.start();
  }

  const tone = (frequency, at, length, { gain = 0.2, type = "sine", slide = 1, filter = 0 } = {}) => {
    if (!context) return;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = /** @type {OscillatorType} */ (type);
    oscillator.frequency.setValueAtTime(frequency, at);
    if (slide !== 1) oscillator.frequency.exponentialRampToValueAtTime(frequency * slide, at + length);
    envelope.gain.setValueAtTime(0.0001, at);
    envelope.gain.exponentialRampToValueAtTime(gain, at + 0.005);
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + length);
    let tail = /** @type {AudioNode} */ (oscillator);
    if (filter) {
      const low = context.createBiquadFilter();
      low.type = "lowpass";
      low.frequency.value = filter;
      tail = oscillator.connect(low);
    }
    tail.connect(envelope).connect(master);
    oscillator.start(at);
    oscillator.stop(at + length + 0.05);
  };
  const burst = (at, length, frequency, gain) => {
    if (!context) return;
    const source = context.createBufferSource();
    source.buffer = noise;
    const band = context.createBiquadFilter();
    band.type = "bandpass";
    band.frequency.value = frequency;
    band.Q.value = 0.8;
    const envelope = context.createGain();
    envelope.gain.setValueAtTime(gain, at);
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + length);
    source.connect(band).connect(envelope).connect(master);
    source.start(at, Math.random());
    source.stop(at + length + 0.02);
  };

  /** 104 bpm in D minor. Parts arrive with the streak: pulse, hat, bass, kick, chords. */
  function beat(at, index) {
    const bar = Math.floor(index / 16) % 4;
    const place = index % 16;
    const root = [73.42, 58.27, 87.31, 65.41][bar];
    if (level >= 1 && place % 4 === 2) burst(at, 0.045, 8200, 0.05);
    if (level >= 2 && [0, 3, 6, 10, 12].includes(place)) tone(root, at, 0.22, { gain: 0.17, type: "sawtooth", filter: 420 });
    if (level >= 3 && place % 4 === 0) tone(118, at, 0.2, { gain: 0.42, slide: 0.36 });
    if (level >= 4 && (place === 4 || place === 12)) burst(at, 0.13, 1700, 0.17);
    if (level >= 5 && (place === 0 || place === 7)) for (const ratio of [2, 2.4, 3, 3.6]) tone(root * ratio, at, 0.5, { gain: 0.035, type: "triangle" });
    if (level >= 6 && place % 2 === 0) tone(root * [4, 6, 4.8, 7.2, 6, 4.8, 8, 6][place / 2], at, 0.12, { gain: 0.03, type: "square", filter: 2600 });
  }
  function schedule() {
    if (!context) return;
    if (nextStep < context.currentTime) nextStep = context.currentTime + 0.05;
    while (nextStep < context.currentTime + 0.16) {
      if (level > 0) beat(nextStep, step);
      step += 1;
      nextStep += 60 / 104 / 4;
    }
  }

  const play = (make) => { if (on && context) make(context.currentTime + 0.01); };
  return {
    get on() { return on; },
    /** Must first run inside a click or key press. */
    set(enabled) {
      on = enabled;
      if (on) start();
      if (!context) return;
      if (on) context.resume();
      master.gain.setTargetAtTime(on ? 0.7 : 0, context.currentTime, 0.08);
      clearInterval(timer);
      if (on) timer = window.setInterval(schedule, 60);
    },
    weather(amount) { if (context) rain.gain.setTargetAtTime(amount * 0.13, context.currentTime, 0.6); },
    streak(count) { level = count; },
    bell() { play((at) => { for (const [offset, pitch] of [[0, 2093], [0.11, 2093]]) for (const [ratio, gain] of [[1, 0.12], [2.76, 0.05], [5.4, 0.02]]) tone(pitch * ratio, at + offset, 0.7 / ratio + 0.12, { gain }); }); },
    pickup() { play((at) => { tone(392, at, 0.09, { gain: 0.09, type: "triangle" }); tone(587, at + 0.07, 0.12, { gain: 0.09, type: "triangle" }); }); },
    radio() { play((at) => { burst(at, 0.09, 1500, 0.22); tone(1180, at + 0.09, 0.07, { gain: 0.06, type: "square", filter: 2200 }); tone(1480, at + 0.18, 0.07, { gain: 0.06, type: "square", filter: 2200 }); burst(at + 0.28, 0.14, 1300, 0.14); }); },
    tape() { play((at) => { burst(at, 0.16, 3400, 0.24); burst(at + 0.12, 0.05, 900, 0.32); }); },
    late() { play((at) => { tone(196, at, 0.26, { gain: 0.12, type: "triangle", slide: 0.7 }); }); },
    snap(index) { play((at) => tone(440 * 2 ** ([0, 3, 5, 7, 10][index % 5] / 12 + Math.floor(index / 5)), at, 0.12, { gain: 0.08, type: "triangle" })); },
    pause(paused) { if (context && on) { if (paused) context.suspend(); else context.resume(); } },
  };
}
