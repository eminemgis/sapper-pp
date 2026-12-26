// SaPper+ — background music and sound effects.
(function () {
  'use strict';
  const Sapper = window.Sapper;
  const C = Sapper.core, S = Sapper.store;
  const $ = id => document.getElementById(id);
  const MUSIC_TRACKS = ['Music/1.mp3', 'Music/2.mp3', 'Music/3.mp3', 'Music/4.mp3', 'Music/5.mp3', 'Music/6.mp3'];
  const p = Sapper.prefs;
  const bgMusic = $('bgMusic');
  let audioCtx = null, musicStarted = false, shuffleBag = [];
  let musicDuckTimer = null;
  const SFX_BOOST = 4;
  const MUSIC_DUCK = 0.5;

  function trackName(src) {
    try { return decodeURIComponent(src.split('/').pop().replace(/\.mp3$/i, '')); } catch (_) { return src; }
  }
  function fmtClock(sec) { return C.fmtClock(sec); }
  function updateMusicUI() {
    if (!bgMusic || !$('musicVol')) return;
    $('musicVol').value = String(Math.round(p.musicVolume * 100));
    $('musicVolLabel').textContent = Math.round(p.musicVolume * 100) + '%';
    $('musicBtn').textContent = (!p.musicOn || bgMusic.paused) ? '▶' : '⏸';
    $('musicBtn').classList.toggle('on', p.musicOn && !bgMusic.paused);
    $('musicTrack').textContent = trackName(MUSIC_TRACKS[p.musicIndex] || '');
    const modeLabel = p.musicMode === 'one' ? '🔂' : (p.musicMode === 'shuffle' ? '🔀' : '🔁');
    const modeTitle = p.musicMode === 'one' ? 'Режим: повтор трека' : (p.musicMode === 'shuffle' ? 'Режим: случайно' : 'Режим: по порядку');
    $('musicMode').textContent = modeLabel;
    $('musicMode').title = modeTitle;
    $('musicMode').classList.toggle('on', p.musicMode !== 'all');
    const dur = bgMusic.duration || 0;
    const cur = bgMusic.currentTime || 0;
    $('musicTime').textContent = `${fmtClock(cur)} / ${fmtClock(dur)}`;
    $('musicSeek').value = dur > 0 ? String(Math.round((cur / dur) * 1000)) : '0';
  }
  function applyMusicState() {
    if (!bgMusic) return;
    bgMusic.volume = p.musicVolume;
    bgMusic.loop = (p.musicMode === 'one');
    updateMusicUI();
  }
  function setMusicSource(index, autoplay) {
    if (!bgMusic || !MUSIC_TRACKS.length) return;
    p.musicIndex = (index + MUSIC_TRACKS.length) % MUSIC_TRACKS.length;
    bgMusic.src = MUSIC_TRACKS[p.musicIndex];
    bgMusic.loop = (p.musicMode === 'one');
    bgMusic.volume = p.musicVolume;
    S.savePrefs();
    updateMusicUI();
    if (autoplay && p.musicOn) startMusicIfNeeded();
  }
  function refillShuffleBag() {
    shuffleBag = MUSIC_TRACKS.map((_, i) => i).filter(i => i !== p.musicIndex);
    C.shuffle(shuffleBag);
  }
  function nextTrackIndex() {
    if (p.musicMode === 'shuffle') {
      if (!shuffleBag.length) refillShuffleBag();
      return shuffleBag.length ? shuffleBag.shift() : p.musicIndex;
    }
    return (p.musicIndex + 1) % MUSIC_TRACKS.length;
  }
  function prevTrackIndex() {
    if (p.musicMode === 'shuffle') {
      if (!shuffleBag.length) refillShuffleBag();
      return shuffleBag.length ? shuffleBag.shift() : p.musicIndex;
    }
    return (p.musicIndex - 1 + MUSIC_TRACKS.length) % MUSIC_TRACKS.length;
  }
  async function startMusicIfNeeded() {
    if (!bgMusic || !p.musicOn) return;
    if (!bgMusic.paused) { musicStarted = true; updateMusicUI(); return; }
    if (!bgMusic.src) setMusicSource(p.musicIndex, false);
    bgMusic.volume = p.musicVolume;
    try { await bgMusic.play(); musicStarted = true; } catch (_) { /* autoplay blocked */ }
    updateMusicUI();
  }
  function toggleMusic() {
    if (!bgMusic) return;
    if (p.musicOn && !bgMusic.paused) {
      p.musicOn = false;
      bgMusic.pause();
      S.savePrefs();
      updateMusicUI();
      return;
    }
    p.musicOn = true;
    S.savePrefs();
    applyMusicState();
    startMusicIfNeeded();
  }
  function setMusicVolume(v) {
    p.musicVolume = C.clamp(v, 0, 1);
    if (bgMusic) bgMusic.volume = p.musicVolume;
    S.savePrefs();
    updateMusicUI();
    if (p.musicOn) startMusicIfNeeded();
  }
  function playNextTrack(manual) {
    if (!MUSIC_TRACKS.length || !bgMusic) return;
    if (p.musicMode === 'one' && !manual) {
      bgMusic.currentTime = 0;
      startMusicIfNeeded();
      return;
    }
    setMusicSource(nextTrackIndex(), p.musicOn);
  }
  function playPrevTrack() {
    if (!MUSIC_TRACKS.length || !bgMusic) return;
    if ((bgMusic.currentTime || 0) > 3) { bgMusic.currentTime = 0; updateMusicUI(); return; }
    setMusicSource(prevTrackIndex(), p.musicOn);
  }
  function cycleMusicMode() {
    p.musicMode = p.musicMode === 'all' ? 'one' : (p.musicMode === 'one' ? 'shuffle' : 'all');
    if (p.musicMode === 'shuffle') refillShuffleBag();
    S.savePrefs();
    applyMusicState();
  }
  function seekMusic(ratio) {
    if (!bgMusic || !isFinite(bgMusic.duration) || bgMusic.duration <= 0) return;
    bgMusic.currentTime = C.clamp(ratio * bgMusic.duration, 0, bgMusic.duration);
    updateMusicUI();
  }

  function applySfxUi() {
    if (!$('soundBtn')) return;
    $('soundBtn').textContent = p.soundOn ? '🔊 Эффекты' : '🔇 Эффекты';
    $('soundBtn').classList.toggle('on', p.soundOn);
    $('sfxVol').value = String(Math.round(p.sfxVolume * 100));
    $('sfxVolLabel').textContent = Math.round(p.sfxVolume * 100) + '%';
  }
  function toggleSound() {
    p.soundOn = !p.soundOn;
    try { localStorage.setItem('sapper-plus-sfx-choice', '1'); } catch (_) {}
    S.savePrefs();
    applySfxUi();
    if (p.soundOn) beep(600, .06, 'sine', .05);
  }
  function setSfxVolume(v) {
    p.sfxVolume = C.clamp(v, 0, 1);
    S.savePrefs();
    applySfxUi();
  }
  function ensureAudio() {
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    } catch (_) {}
    return audioCtx;
  }
  function duckMusic() {
    if (!bgMusic || bgMusic.paused || !p.musicOn) return;
    bgMusic.volume = p.musicVolume * MUSIC_DUCK;
    if (musicDuckTimer) clearTimeout(musicDuckTimer);
    musicDuckTimer = setTimeout(() => {
      musicDuckTimer = null;
      if (bgMusic) bgMusic.volume = p.musicVolume;
    }, 180);
  }
  function beep(freq, dur, type, vol) {
    if (!p.soundOn) return;
    try {
      const ctx = ensureAudio();
      if (!ctx) return;
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = type; o.frequency.value = freq;
      // SFX are short blips with low base volumes; boost them so they stay
      // audible over background music on phone speakers.
      const v = Math.max(0.0001, Math.min(0.9, (vol || 0.05) * p.sfxVolume * SFX_BOOST));
      g.gain.setValueAtTime(v, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(.0001, ctx.currentTime + dur);
      o.connect(g); g.connect(ctx.destination);
      o.start(); o.stop(ctx.currentTime + dur);
      duckMusic();
    } catch (_) {}
  }
  function beepWin() {
    [660, 880, 1100].forEach((f, k) => setTimeout(() => beep(f, .12, 'sine', .07), k * 110));
  }

  function init() {
    if (bgMusic) {
      bgMusic.addEventListener('loadedmetadata', updateMusicUI);
      bgMusic.addEventListener('timeupdate', () => { if ($('topExtras').offsetParent !== null) updateMusicUI(); });
      bgMusic.addEventListener('play', updateMusicUI);
      bgMusic.addEventListener('pause', updateMusicUI);
      bgMusic.addEventListener('ended', () => { if (p.musicMode !== 'one') playNextTrack(false); });
    }
    const mobile = window.matchMedia('(pointer: coarse), (max-width: 760px)').matches;
    bgMusic.preload = mobile ? 'none' : 'auto';
    setMusicSource(p.musicIndex, false);
    if (p.musicMode === 'shuffle') refillShuffleBag();
    applyMusicState();
    applySfxUi();
    if (!mobile) startMusicIfNeeded();
    if (!mobile) {
      const unlock = () => startMusicIfNeeded();
      window.addEventListener('pointerdown', unlock, { passive: true });
      window.addEventListener('keydown', unlock);
    }
  }

  Sapper.audio = {
    MUSIC_TRACKS, init, updateMusicUI, applyMusicState, applySfxUi,
    setMusicSource, toggleMusic, setMusicVolume, playNextTrack, playPrevTrack,
    cycleMusicMode, seekMusic, toggleSound, setSfxVolume, beep, beepWin, startMusicIfNeeded
  };
})();
