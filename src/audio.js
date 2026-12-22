// 程序化音效：风声 / 刻滑声 / 拾取 / 撞击（WebAudio，无需音频文件）
export class GameAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }

  _ensure() {
    if (this.ctx) return true;
    try {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    } catch { return false; }
    const ctx = this.ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.9;
    this.master.connect(ctx.destination);

    // 白噪声源（共享）
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.noiseBuf = buf;

    // 风声：低通白噪声，音量随速度
    this.wind = this._noiseLoop(400, 'lowpass');
    this.windGain = this.wind.gain;
    // 刻滑声：带通噪声，转弯时增强
    this.carve = this._noiseLoop(1400, 'bandpass');
    this.carveGain = this.carve.gain;
    this.snow = this._noiseLoop(2200,'bandpass');
    this.snow.filter.Q.value = 0.45;
    // A short, damped pulse repeated at the freehub engagement rate.
    const ticks=ctx.createBuffer(1,Math.round(ctx.sampleRate*.05),ctx.sampleRate);
    const samples=ticks.getChannelData(0);
    for(let i=0;i<samples.length;i++){
      const t=i/ctx.sampleRate;
      samples[i]=Math.exp(-t*890)*(Math.sin(t*8220)+.42*Math.sin(t*13300));
    }
    this.freehub=ctx.createBufferSource();
    this.freehub.buffer=ticks;
    this.freehub.loop=true;
    this.freewheel=ctx.createGain();
    this.freewheel.gain.value=0;
    this.freehub.connect(this.freewheel).connect(this.master);
    this.freehub.start();
    return true;
  }

  _noiseLoop(freq, type) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = freq;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    src.connect(filter).connect(gain).connect(this.master);
    src.start();
    return { src, filter, gain };
  }

  resume() {
    if (!this._ensure()) return;
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.value = m ? 0 : 0.9;
  }

  // speed01: 0..1, carve01: 0..1
  updateLoops(speed01, carve01, grounded = true) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.freewheel.gain.setTargetAtTime(0,t,.038);
    const contact = grounded ? Math.sqrt(speed01) : 0;
    this.snow.gain.gain.setTargetAtTime(contact*(0.032+Math.sin(t*21)*0.004),t,0.04);
    this.snow.filter.frequency.setTargetAtTime(1150+speed01*1900,t,0.08);
    this.carve.filter.frequency.setTargetAtTime(650+carve01*1150,t,0.065);
    this.windGain.gain.setTargetAtTime(speed01 * speed01 * 0.5, t, 0.1);
    this.wind.filter.frequency.setTargetAtTime(300 + speed01 * 700, t, 0.1);
    this.carveGain.gain.setTargetAtTime(carve01 * speed01 * 0.35, t, 0.05);
  }

  bicycle(g,road,waterDistance,dt) {
    if(!this.ctx)return;
    const t=this.ctx.currentTime;
    const speed=g.speed/21;
    const rolling=g.grounded?speed:0;
    this.freehub.playbackRate.setTargetAtTime(.42+speed*2.7,t,.07);
    this.freewheel.gain.setTargetAtTime(.068*(1-g.pedaling)*Math.min(1,rolling*4),t,.08);
    this.wind.filter.frequency.setTargetAtTime(330+speed*740,t,.24);
    this.windGain.gain.setTargetAtTime(.068+.22*speed+.028*Math.sin(t*.74),t,.3);
    this.snow.filter.frequency.setTargetAtTime(460+road*860,t,.08);
    this.snow.gain.gain.setTargetAtTime(rolling*(.08+.041*Math.sin(t*37)),t,.09);
    this.carve.filter.frequency.setTargetAtTime(1200,t,.17);
    this.carveGain.gain.setTargetAtTime(.046*Math.max(0,1-waterDistance/18)*(.77+.23*Math.sin(t*2.7)),t,.26);
    if(this.muted)return;
    // Sparse finch phrases. The quieter laps at the shore use the same
    // master gain as the rolling and wind sounds.
    this.birdDelay=(this.birdDelay??1.4)-dt;
    if(this.birdDelay<=0) {
      this.birdDelay=5+Math.random()*9;
      const pitch=1550+Math.random()*900;
      for(let i=0;i<3;i++){
        const start=t+i*.156;
        const voice=this.ctx.createOscillator(), envelope=this.ctx.createGain();
        voice.frequency.setValueAtTime(pitch*(1+.08*i),start);
        voice.frequency.exponentialRampToValueAtTime(pitch*1.52,start+.052);
        voice.frequency.exponentialRampToValueAtTime(pitch*.92,start+.119);
        envelope.gain.setValueAtTime(0,start);
        envelope.gain.linearRampToValueAtTime(.012,start+.043);
        envelope.gain.exponentialRampToValueAtTime(.0001,start+.126);
        voice.connect(envelope).connect(this.master);
        voice.start(start);voice.stop(start+.13);
      }
    }
  }

  /** Urethane on asphalt: a low rumble with tread hiss, plus the weather around it. */
  road({ speed, grounded, wet, rain, slide, scrape, verge, wind }) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, v = Math.min(1, speed / 24), on = grounded ? 1 : 0;
    this.roll ??= this._noiseLoop(170, 'lowpass');
    this.rainfall ??= this._noiseLoop(5200, 'highpass');
    this.patter ??= this._noiseLoop(1500, 'bandpass');
    this.squeal ??= this._noiseLoop(980, 'bandpass');
    this.squeal.filter.Q.value = 5;
    this.freewheel.gain.setTargetAtTime(0, t, .04);
    this.roll.filter.frequency.setTargetAtTime(110 + v * 420 + (verge ? 500 : 0), t, .07);
    this.roll.gain.gain.setTargetAtTime(on * (Math.sqrt(v) * .85 + (verge ? .5 * v : 0)), t, .035);
    this.snow.filter.frequency.setTargetAtTime(1500 + v * 1900 + wet * 1700, t, .08);
    this.snow.gain.gain.setTargetAtTime(on * v * (.075 + .17 * wet), t, .05);
    this.squeal.filter.frequency.setTargetAtTime(700 + 420 * v + (scrape ? 1500 : 0), t, .05);
    this.squeal.gain.gain.setTargetAtTime(on * Math.min(1, slide * (1 - .5 * wet) * .55 + scrape * .8), t, .04);
    this.carveGain.gain.setTargetAtTime(0, t, .05);
    this.wind.filter.frequency.setTargetAtTime(260 + v * 850, t, .12);
    this.windGain.gain.setTargetAtTime(v * v * .5 + .025 + wind * .035 * (1 + .5 * Math.sin(t * .8)), t, .15);
    this.rainfall.gain.gain.setTargetAtTime(rain * .085, t, .5);
    this.patter.gain.gain.setTargetAtTime(rain * .13, t, .5);
  }
  quietRoad() {
    if (!this.ctx) return;
    for (const n of [this.roll, this.rainfall, this.patter, this.squeal]) n?.gain.gain.setTargetAtTime(0, this.ctx.currentTime, .1);
  }
  _burst(freq, end, time, level, type = 'lowpass', delay = 0) {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx, t = ctx.currentTime + delay, src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = this.noiseBuf; src.loop = true; f.type = type;
    f.frequency.setValueAtTime(freq, t); f.frequency.exponentialRampToValueAtTime(end, t + time);
    g.gain.setValueAtTime(.0001, t); g.gain.linearRampToValueAtTime(level, t + Math.min(.02, time * .1)); g.gain.exponentialRampToValueAtTime(.001, t + time);
    src.connect(f).connect(g).connect(this.master); src.start(t, Math.random()); src.stop(t + time + .02);
  }
  pop() { this._burst(2600, 420, .09, .8, 'bandpass'); this._burst(300, 90, .08, .5); }
  clack(k) { this._burst(1900, 260, .10, .5 + .4 * k, 'bandpass'); this._burst(260, 60, .16, .6 * k + .2); }
  knock() { this._burst(520, 120, .16, .7); }
  thunder(delay, near) {
    this._burst(900 * near + 160, 50, 1.1, .75 * near + .15, 'lowpass', delay);
    for (let i = 0; i < 4; i++) this._burst(170 + Math.random() * 120, 38, 1.6 + Math.random() * 1.6, .5 * near + .16, 'lowpass', delay + .25 + i * .5 * Math.random());
  }

  touchdown(strength) {
    if (!this.ctx || this.muted) return;
    const ctx=this.ctx, t=ctx.currentTime;
    const src=ctx.createBufferSource(), gain=ctx.createGain(), filter=ctx.createBiquadFilter();
    src.buffer=this.noiseBuf;
    filter.type='lowpass';
    filter.frequency.setValueAtTime(1550,t);
    filter.frequency.exponentialRampToValueAtTime(130,t+0.19);
    gain.gain.setValueAtTime(0.56*strength,t);
    gain.gain.exponentialRampToValueAtTime(0.001,t+0.26);
    src.connect(filter).connect(gain).connect(this.master);
    src.start(t); src.stop(t+0.28);
  }

  ding() {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(880, t);
    o.frequency.exponentialRampToValueAtTime(1760, t + 0.08);
    g.gain.setValueAtTime(0.25, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
    o.connect(g).connect(this.master);
    o.start(t); o.stop(t + 0.32);
  }

  gateChime() {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx, t = ctx.currentTime;
    [523, 659, 784].forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'triangle';
      o.frequency.value = f;
      g.gain.setValueAtTime(0.18, t + i * 0.07);
      g.gain.exponentialRampToValueAtTime(0.001, t + i * 0.07 + 0.35);
      o.connect(g).connect(this.master);
      o.start(t + i * 0.07); o.stop(t + i * 0.07 + 0.4);
    });
  }

  whoosh() {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.setValueAtTime(600, t);
    f.frequency.exponentialRampToValueAtTime(2400, t + 0.25);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.3, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.4);
    src.connect(f).connect(g).connect(this.master);
    src.start(t); src.stop(t + 0.45);
  }

  crash() {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(900, t);
    f.frequency.exponentialRampToValueAtTime(120, t + 0.5);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.7, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.6);
    src.connect(f).connect(g).connect(this.master);
    src.start(t); src.stop(t + 0.65);
    const o = ctx.createOscillator();
    const og = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(90, t);
    o.frequency.exponentialRampToValueAtTime(35, t + 0.4);
    og.gain.setValueAtTime(0.5, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.45);
    o.connect(og).connect(this.master);
    o.start(t); o.stop(t + 0.5);
  }
}
