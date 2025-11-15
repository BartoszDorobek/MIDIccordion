(function(){
  const mappingChars = [
    "q","a","z","w","s","x","e","d","c",
    "r","f","v","t","g","b",
    "y","h","n","u","j","m","i","k",
    ",","o","l",".","p",";","/"
  ];
  const topRowNumbers = ['1','2','3','4','5','6','7','8','9','0'];
  const aliasMap = {
    '2':'z','3':'x','4':'c','5':'v','6':'b','7':'n','8':'m',
    '9':',','0':'.'
  };

  let baseNote = 48; // MIDI
  let octaveShift = 0;
  let transpose = 0;

  const activeVoices = new Map(); // canonical key -> Voice
  const pressedKeys = new Set(); // physical keys currently down (lowercase)
  const pointerPressed = new Set(); // canonical keys pressed via pointer

  let audioCtx;
  let masterGain;

  // sound params (controlled by UI)
  let waveform = 'sawtooth';
  let cutoff = 10000;
  let attack = 0.00;
  let release = 0.02;
  let masterVolume = 0.5;
  let filterQ = 1.0;
  let vibRate = 0.0;
  let vibDepth = 0.5; // semitones
  let delayTime = 0.0;
  let delayFb = 0.0;
  let delayNode = null;
  let delayFeedback = null;

  function midiToFreq(m){ return 440 * Math.pow(2, (m - 69) / 12); }

  function midiToNoteName(m) {
    const names = ['C','C#','D','Eb','E','F','F#','G','Ab','A','Bb','B'];
    // normalize modulo so negative midi numbers still index into the names array
    const n = ((m % 12) + 12) % 12;
    // Previously the octave number was appended to the note (e.g. C1).
    // Per request, keep only the note name. The old logic is left commented
    // for reference.
    // const octave = Math.floor(m / 12) - 1;
    // return `${names[n]}${octave}`;
    return `${names[n]}`;
  }

  function ensureAudio(){
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (!masterGain) {
      masterGain = audioCtx.createGain();
      masterGain.gain.value = masterVolume;
      masterGain.connect(audioCtx.destination);
      // create delay node with feedback
      delayNode = audioCtx.createDelay(5.0);
      delayNode.delayTime.value = delayTime;
      delayFeedback = audioCtx.createGain();
      delayFeedback.gain.value = delayFb;
      delayNode.connect(delayFeedback);
      delayFeedback.connect(delayNode);
    }
  }

  function createVoice(freq, midi){
    if (!audioCtx) ensureAudio();
    const osc = audioCtx.createOscillator();
    const filter = audioCtx.createBiquadFilter();
    const vibratoOsc = audioCtx.createOscillator();
    const vibratoGain = audioCtx.createGain();
    const gain = audioCtx.createGain();

    osc.type = waveform;
    osc.frequency.value = freq;

    filter.type = 'lowpass';
    filter.frequency.value = cutoff;
    filter.Q.value = filterQ;

    gain.gain.value = 0.0001; // start near zero

    // vibrato
    vibratoOsc.type = 'sine';
    vibratoOsc.frequency.value = vibRate;
    vibratoGain.gain.value = freq * (Math.pow(2, vibDepth / 12) - 1);
    vibratoOsc.connect(vibratoGain);
    vibratoGain.connect(osc.frequency);

    osc.connect(filter);
    filter.connect(gain);
    // connect through delay and direct to master
    gain.connect(delayNode);
    delayNode.connect(masterGain);
    gain.connect(masterGain);

    osc.start();
    vibratoOsc.start();

    // attack
    const now = audioCtx.currentTime;
    gain.gain.cancelScheduledValues(now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(masterVolume, now + Math.max(0.001, attack));

    return {osc, filter, gain, midi, noteName: midiToNoteName(midi), vibratoOsc, vibratoGain};
  }

  function stopVoice(voice){
    if (!voice || !audioCtx) return;
    const now = audioCtx.currentTime;
    voice.gain.gain.cancelScheduledValues(now);
    voice.gain.gain.setValueAtTime(voice.gain.gain.value, now);
    voice.gain.gain.linearRampToValueAtTime(0.0001, now + Math.max(0.001, release));
    try { voice.osc.stop(now + Math.max(0.02, release + 0.01)); } catch(e){}
    try { voice.vibratoOsc.stop(now + Math.max(0.02, release + 0.01)); } catch(e){}
  }

  function canonicalForKey(key){
    key = String(key).toLowerCase();
    if (aliasMap[key]) return aliasMap[key];
    return key;
  }

  function getIndexForKey(key){
    const can = canonicalForKey(key);
    if (can === '1') {
      const qIndex = mappingChars.indexOf('q');
      return qIndex - 1; // one semitone below q
    }
    return mappingChars.indexOf(can);
  }

  // Press/release helpers used by both keyboard and pointer handlers
  function pressByPhysical(physical){
    const p = String(physical).toLowerCase();
    pressedKeys.add(p);
    const canonical = canonicalForKey(p);
    _pressCanonicalIfNeeded(canonical);
    updateActiveNotes();
    markKeyDown(p, true);
  }

  function releaseByPhysical(physical){
    const p = String(physical).toLowerCase();
    pressedKeys.delete(p);
    const canonical = canonicalForKey(p);
    _releaseCanonicalIfFree(canonical);
    markKeyDown(p, false);
  }

  function pressByPointer(char){
    const can = canonicalForKey(char);
    pointerPressed.add(can);
    _pressCanonicalIfNeeded(can);
    updateActiveNotes();
    markKeyDown(char, true);
  }

  function releaseByPointer(char){
    const can = canonicalForKey(char);
    pointerPressed.delete(can);
    _releaseCanonicalIfFree(can);
    markKeyDown(char, false);
  }

  function _pressCanonicalIfNeeded(canonical){
    const idx = getIndexForKey(canonical);
    if (idx === -1) return;
    const midi = baseNote + idx + octaveShift * 12 + transpose;
    const freq = midiToFreq(midi);
    if (!audioCtx) ensureAudio();
    if (!activeVoices.has(canonical)){
      const v = createVoice(freq, midi);
      activeVoices.set(canonical, v);
    }
  }

  function _releaseCanonicalIfFree(canonical){
    const stillHeld = Array.from(pressedKeys).some(k => canonicalForKey(k) === canonical) || pointerPressed.has(canonical);
    if (!stillHeld) {
      const v = activeVoices.get(canonical);
      if (v) {
        stopVoice(v);
        activeVoices.delete(canonical);
        updateActiveNotes();
      }
    }
  }

  function updateActiveNotes(){
    const out = (Array.from(activeVoices.values()).map(v => v.noteName)).join(', ') || '—';
    const el = document.getElementById('activeNotes');
    if (el) el.textContent = out;
  }

  function renderKeyboard(){
    const el = document.getElementById('keyboard');
    if (!el) return;
    el.innerHTML = '';
    const cols = [];
    for (let i = 0; i < mappingChars.length; i += 3) cols.push(mappingChars.slice(i, i + 3));

    cols.forEach((col, colIndex) => {
      const colEl = document.createElement('div');
      colEl.className = 'key-column';

      if (topRowNumbers[colIndex]){
        const topChar = topRowNumbers[colIndex];
        const topDiv = document.createElement('div');
        topDiv.className = 'key top';
        topDiv.id = `key-${String(topChar).toLowerCase()}`;
        topDiv.setAttribute('role','button');
        topDiv.setAttribute('tabindex','0');
        topDiv.dataset.key = String(topChar).toLowerCase();

        if (topChar === '1'){
          const qIndex = mappingChars.indexOf('q');
          // Display name should reflect transpose but remain independent of octaveShift.
          const displayMidi = baseNote + (qIndex - 1) + transpose;
          const name = midiToNoteName(displayMidi);
          topDiv.innerHTML = `<div class="note">${name}</div><div class="char">${escapeHtml(topChar)}</div>`;
        } else {
          const aliasTo = aliasMap[topChar];
          const idxBottom = mappingChars.indexOf(aliasTo);
          if (idxBottom === -1){
            topDiv.innerHTML = `<div class="note">—</div><div class="char">${escapeHtml(topChar)}</div>`;
            topDiv.classList.add('disabled');
          } else {
            // include transpose so visualization follows transpose, but do not add octaveShift
            const displayMidi = baseNote + idxBottom + transpose;
            const name = midiToNoteName(displayMidi);
            topDiv.innerHTML = `<div class="note">${name}</div><div class="char">${escapeHtml(topChar)}</div>`;
          }
        }
        colEl.appendChild(topDiv);
      }

      col.forEach((ch) => {
        const idx = getIndexForKey(ch);
        const div = document.createElement('div');
        div.className = 'key';
        const id = `key-${String(ch).toLowerCase()}`;
        div.id = id;
        div.setAttribute('role','button');
        div.setAttribute('tabindex','0');
        div.dataset.key = String(ch).toLowerCase();
        if (idx === -1){
          div.innerHTML = `<div class="note">—</div><div class="char">${escapeHtml(ch)}</div>`;
          div.classList.add('disabled');
        } else {
          // Use a display midi that reflects transpose but not octaveShift so
          // visual labels follow transpose while remaining stable across octave changes.
          const displayMidi = baseNote + idx + transpose;
          const name = midiToNoteName(displayMidi);
          div.innerHTML = `<div class="note">${name}</div><div class="char">${escapeHtml(ch)}</div>`;
        }
        colEl.appendChild(div);
      });
      el.appendChild(colEl);
    });

    // update base note label too
    updateStatusLabels();

    // attach pointer handlers after rendering
    attachPointerHandlers();
  }

  function escapeHtml(s){ return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }

  function markKeyDown(key, down){
    const k = String(key).toLowerCase();
    const el = document.getElementById(`key-${k}`);
    if (!el) return;
    el.classList.toggle('down', down);
    el.setAttribute('aria-pressed', down ? 'true' : 'false');
  }

  function attachPointerHandlers(){
    const keys = document.querySelectorAll('#keyboard .key:not(.disabled)');
    keys.forEach(k => {
      // avoid duplicating handlers
      if (k._hasPointer) return;
      k.addEventListener('pointerdown', (ev) => {
        ev.preventDefault();
        const ch = k.dataset.key;
        pressByPointer(ch);
      });
      k.addEventListener('pointerup', (ev) => {
        ev.preventDefault();
        const ch = k.dataset.key;
        releaseByPointer(ch);
      });
      k.addEventListener('pointerleave', (ev) => {
        // treat leaving while pressed as release for pointer interactions
        if (ev.pressure === 0) return;
        const ch = k.dataset.key;
        releaseByPointer(ch);
      });
      // keyboard activation for focused key
      k.addEventListener('keydown', (ev) => {
        if (ev.code === 'Space' || ev.key === ' ' || ev.key === 'Enter'){
          ev.preventDefault();
          const ch = k.dataset.key;
          pressByPointer(ch);
        }
      });
      k.addEventListener('keyup', (ev) => {
        if (ev.code === 'Space' || ev.key === ' ' || ev.key === 'Enter'){
          ev.preventDefault();
          const ch = k.dataset.key;
          releaseByPointer(ch);
        }
      });
      k._hasPointer = true;
    });
  }

  // Controls wiring
  function setupControls(){
    const octDown = document.getElementById('octDown');
    const octUp = document.getElementById('octUp');
    const transDown = document.getElementById('transDown');
    const transUp = document.getElementById('transUp');
    if (octDown) octDown.addEventListener('click', ()=>{ octaveShift--; renderKeyboard(); });
    if (octUp) octUp.addEventListener('click', ()=>{ octaveShift++; renderKeyboard(); });
    if (transDown) transDown.addEventListener('click', ()=>{ transpose--; renderKeyboard(); });
    if (transUp) transUp.addEventListener('click', ()=>{ transpose++; renderKeyboard(); });

    const waveSel = document.getElementById('waveform');
    const cutoffEl = document.getElementById('cutoff');
    const cutoffLabel = document.getElementById('cutoffLabel');
    const attackEl = document.getElementById('attack');
    const attackLabel = document.getElementById('attackLabel');
    const releaseEl = document.getElementById('release');
    const releaseLabel = document.getElementById('releaseLabel');
    const volEl = document.getElementById('volume');
    const volLabel = document.getElementById('volLabel');
    const qEl = document.getElementById('filterQ');
    const qLabel = document.getElementById('qLabel');
    const vibRateEl = document.getElementById('vibRate');
    const vibRateLabel = document.getElementById('vibRateLabel');
    const vibDepthEl = document.getElementById('vibDepth');
    const vibDepthLabel = document.getElementById('vibDepthLabel');
    const delayTimeEl = document.getElementById('delayTime');
    const delayTimeLabel = document.getElementById('delayTimeLabel');
    const delayFbEl = document.getElementById('delayFb');
    const delayFbLabel = document.getElementById('delayFbLabel');

    if (waveSel) waveSel.addEventListener('change', (e)=>{ waveform = e.target.value; activeVoices.forEach(v=>{ try{ v.osc.type = waveform; } catch(e){} }); });
    if (cutoffEl) cutoffEl.addEventListener('input', (e)=>{ cutoff = Number(e.target.value); if (cutoffLabel) cutoffLabel.textContent = cutoff; activeVoices.forEach(v=>{ try{ v.filter.frequency.setTargetAtTime(cutoff, audioCtx.currentTime, 0.01); } catch(e){} }); });
    if (attackEl) attackEl.addEventListener('input', (e)=>{ attack = Number(e.target.value); if (attackLabel) attackLabel.textContent = attack; });
    if (releaseEl) releaseEl.addEventListener('input', (e)=>{ release = Number(e.target.value); if (releaseLabel) releaseLabel.textContent = release; });
    if (volEl) volEl.addEventListener('input', (e)=>{ masterVolume = Number(e.target.value); if (volLabel) volLabel.textContent = masterVolume.toFixed(2); if (masterGain) masterGain.gain.setTargetAtTime(masterVolume, audioCtx.currentTime, 0.01); });

    if (qEl) qEl.addEventListener('input', (e)=>{ filterQ = Number(e.target.value); if (qLabel) qLabel.textContent = filterQ.toFixed(1); activeVoices.forEach(v=>{ try{ v.filter.Q.setTargetAtTime(filterQ, audioCtx.currentTime, 0.01); } catch(e){} }); });

    if (vibRateEl) vibRateEl.addEventListener('input', (e)=>{ vibRate = Number(e.target.value); if (vibRateLabel) vibRateLabel.textContent = vibRate.toFixed(1); activeVoices.forEach(v=>{ try{ v.vibratoOsc.frequency.setTargetAtTime(vibRate, audioCtx.currentTime, 0.01); } catch(e){} }); });

    if (vibDepthEl) vibDepthEl.addEventListener('input', (e)=>{ vibDepth = Number(e.target.value); if (vibDepthLabel) vibDepthLabel.textContent = vibDepth.toFixed(2); activeVoices.forEach(v=>{ try{ const freq = v.osc.frequency.value; v.vibratoGain.gain.setTargetAtTime(freq * (Math.pow(2, vibDepth/12)-1), audioCtx.currentTime, 0.01); } catch(e){} }); });

    if (delayTimeEl) delayTimeEl.addEventListener('input', (e)=>{ delayTime = Number(e.target.value); if (delayTimeLabel) delayTimeLabel.textContent = delayTime.toFixed(2); if (delayNode) delayNode.delayTime.setTargetAtTime(delayTime, audioCtx.currentTime, 0.01); });

    if (delayFbEl) delayFbEl.addEventListener('input', (e)=>{ delayFb = Number(e.target.value); if (delayFbLabel) delayFbLabel.textContent = delayFb.toFixed(2); if (delayFeedback) delayFeedback.gain.setTargetAtTime(delayFb, audioCtx.currentTime, 0.01); });
  }

  function updateStatusLabels(){
    const octEl = document.getElementById('octaveLabel');
    const transEl = document.getElementById('transposeLabel');
    const baseEl = document.getElementById('baseNoteLabel');
    if (octEl) octEl.textContent = String(octaveShift);
    if (transEl) transEl.textContent = String(transpose);
    if (baseEl) {
      const effectiveBase = baseNote + octaveShift * 12 + transpose;
      baseEl.textContent = `${midiToNoteName(effectiveBase)} (MIDI ${effectiveBase})`;
    }
  }

  function initSoundUI(){
    const cutoffEl = document.getElementById('cutoff');
    const cutoffLabel = document.getElementById('cutoffLabel');
    const qEl = document.getElementById('filterQ');
    const qLabel = document.getElementById('qLabel');
    const attackEl = document.getElementById('attack');
    const attackLabel = document.getElementById('attackLabel');
    const releaseEl = document.getElementById('release');
    const releaseLabel = document.getElementById('releaseLabel');
    const volEl = document.getElementById('volume');
    const volLabel = document.getElementById('volLabel');
    const vibRateEl = document.getElementById('vibRate');
    const vibRateLabel = document.getElementById('vibRateLabel');
    const vibDepthEl = document.getElementById('vibDepth');
    const vibDepthLabel = document.getElementById('vibDepthLabel');
    const delayTimeEl = document.getElementById('delayTime');
    const delayTimeLabel = document.getElementById('delayTimeLabel');
    const delayFbEl = document.getElementById('delayFb');
    const delayFbLabel = document.getElementById('delayFbLabel');

    if (cutoffEl) { cutoffEl.value = cutoff; if (cutoffLabel) cutoffLabel.textContent = cutoff; }
    if (qEl) { qEl.value = filterQ; if (qLabel) qLabel.textContent = filterQ.toFixed(1); }
    if (attackEl) { attackEl.value = attack; if (attackLabel) attackLabel.textContent = attack; }
    if (releaseEl) { releaseEl.value = release; if (releaseLabel) releaseLabel.textContent = release; }
    if (volEl) { volEl.value = masterVolume; if (volLabel) volLabel.textContent = masterVolume.toFixed(2); }
    if (vibRateEl) { vibRateEl.value = vibRate; if (vibRateLabel) vibRateLabel.textContent = vibRate; }
    if (vibDepthEl) { vibDepthEl.value = vibDepth; if (vibDepthLabel) vibDepthLabel.textContent = vibDepth.toFixed(2); }
    if (delayTimeEl) { delayTimeEl.value = delayTime; if (delayTimeLabel) delayTimeLabel.textContent = delayTime.toFixed(2); }
    if (delayFbEl) { delayFbEl.value = delayFb; if (delayFbLabel) delayFbLabel.textContent = delayFb.toFixed(2); }
  }

  function resetSoundSettings(){
    waveform = 'sawtooth';
    cutoff = 10000;
    attack = 0.00;
    release = 0.02;
    masterVolume = 0.5;
    filterQ = 1.0;
    vibRate = 0.0;
    vibDepth = 0.5;
    delayTime = 0.0;
    delayFb = 0.0;
    initSoundUI();
    activeVoices.forEach(v => {
      try{ v.osc.type = waveform; } catch(e){}
      try{ v.filter.frequency.setTargetAtTime(cutoff, audioCtx.currentTime, 0.01); } catch(e){}
      try{ v.filter.Q.setTargetAtTime(filterQ, audioCtx.currentTime, 0.01); } catch(e){}
      try{ v.vibratoOsc.frequency.setTargetAtTime(vibRate, audioCtx.currentTime, 0.01); } catch(e){}
      try{ const freq = v.osc.frequency.value; v.vibratoGain.gain.setTargetAtTime(freq * (Math.pow(2, vibDepth/12)-1), audioCtx.currentTime, 0.01); } catch(e){}
    });
    if (masterGain) masterGain.gain.setTargetAtTime(masterVolume, audioCtx.currentTime, 0.01);
    if (delayNode) delayNode.delayTime.setTargetAtTime(delayTime, audioCtx.currentTime, 0.01);
    if (delayFeedback) delayFeedback.gain.setTargetAtTime(delayFb, audioCtx.currentTime, 0.01);
  }

  // Global keyboard handlers (physical keyboard)
  function keydownHandler(e){
    if (e.repeat) return;
    const physical = String(e.key).toLowerCase();
    pressByPhysical(physical);
  }

  function keyupHandler(e){
    const physical = String(e.key).toLowerCase();
    releaseByPhysical(physical);
  }

  // Theme toggle wiring
  function applyTheme(theme){
    const isDark = theme === 'dark';
    document.body.classList.toggle('dark', isDark);
    try{
      // remove any preload style that may have been injected on page load
      const preload = document.getElementById('theme-preload');
      if (preload && preload.parentNode) preload.parentNode.removeChild(preload);
      document.documentElement.style.background = isDark ? '#1a1f2e' : '#f3f7fb';
    }catch(e){}
    const btn = document.getElementById('themeToggle');
    if (btn) btn.textContent = isDark ? '🌙' : '☀️';
  }

  function setupThemeToggle(){
    const btn = document.getElementById('themeToggle');
    if (!btn) return;
    const saved = localStorage.getItem('accordion:theme');
    if (saved) applyTheme(saved);
    btn.addEventListener('click', ()=>{
      // toggle class first, then apply full theme (including html background)
      const isDark = document.body.classList.toggle('dark');
      applyTheme(isDark ? 'dark' : 'light');
      localStorage.setItem('accordion:theme', isDark ? 'dark' : 'light');
    });
  }

  // Init
  renderKeyboard();
  setupControls();
  initSoundUI();
  const resetBtn = document.getElementById('resetSettings');
  if (resetBtn) resetBtn.addEventListener('click', resetSoundSettings);
  setupThemeToggle();
  window.addEventListener('keydown', keydownHandler);
  window.addEventListener('keyup', keyupHandler);

  // expose for debugging
  window._accordion = {mappingChars, getIndexForKey, renderKeyboard};

})();
