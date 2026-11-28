/**
 * Monsoon Commutator - Persistent Audio Manager & 3-Level Shared Engine
 * Uses Web Audio API on window.__monsoonAudio so BGM loops seamlessly across scenes,
 * starts only after user interaction, and rate-limits SFX to prevent overlap.
 */
gdjs.MonsoonAudio = (function () {
  if (typeof window !== "undefined" && window.__monsoonAudio) {
    return window.__monsoonAudio;
  }

  const readFlag = (key, fallback) => {
    try {
      if (typeof localStorage === "undefined") return fallback;
      const v = localStorage.getItem(key);
      return v === null ? fallback : v !== "false";
    } catch {
      return fallback;
    }
  };

  const writeFlag = (key, val) => {
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.setItem(key, val ? "true" : "false");
      }
    } catch {}
  };

  const COOLDOWNS = {
    coin: 75,
    switch: 120,
    damage: 320,
    level_complete: 600,
    gameover: 600,
    victory: 600,
    click: 60,
  };

  const FILES = {
    bgm: "bgm_monsoon.wav",
    coin: "CoinPickUp.wav",
    switch: "sfx_switch.wav",
    damage: "sfx_damage.wav",
    level_complete: "sfx_level_complete.wav",
    gameover: "sfx_gameover.wav",
    victory: "sfx_victory.wav",
  };

  const api = {
    musicEnabled: readFlag("mc_music_on", true),
    sfxEnabled: readFlag("mc_sfx_on", true),
    unlocked: false,
    ctx: null,
    bgmGain: null,
    sfxGain: null,
    buffers: {},
    loadingStarted: false,
    bgmSource: null,
    lastPlayedAt: {},
    activeSfxCount: 0,
    maxSfxVoices: 6,
    listenersBound: false,

    _ensureContext() {
      if (this.ctx) return this.ctx;
      if (typeof window === "undefined") return null;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
      this.bgmGain = this.ctx.createGain();
      this.bgmGain.gain.value = this.musicEnabled ? 0.42 : 0;
      this.bgmGain.connect(this.ctx.destination);

      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = this.sfxEnabled ? 0.72 : 0;
      this.sfxGain.connect(this.ctx.destination);
      return this.ctx;
    },

    _loadAllBuffers() {
      if (this.loadingStarted || !this.ctx || typeof fetch === "undefined") return;
      this.loadingStarted = true;
      Object.keys(FILES).forEach((key) => {
        fetch(FILES[key])
          .then((r) => (r.ok ? r.arrayBuffer() : null))
          .then((buf) => (buf && this.ctx ? this.ctx.decodeAudioData(buf) : null))
          .then((decoded) => {
            if (!decoded) return;
            this.buffers[key] = decoded;
            if (key === "bgm" && this.musicEnabled && this.unlocked && !this.bgmSource) {
              this._startBgm();
            }
          })
          .catch(() => {});
      });
    },

    _startBgm() {
      if (!this.ctx || !this.buffers.bgm || this.bgmSource || !this.musicEnabled) return;
      if (this.ctx.state === "suspended") return;
      const src = this.ctx.createBufferSource();
      src.buffer = this.buffers.bgm;
      src.loop = true;
      src.connect(this.bgmGain);
      src.onended = () => {
        if (this.bgmSource === src) this.bgmSource = null;
      };
      src.start(0);
      this.bgmSource = src;
    },

    _stopBgm() {
      if (this.bgmSource) {
        try {
          this.bgmSource.stop();
        } catch {}
        this.bgmSource = null;
      }
    },

    unlock() {
      const ctx = this._ensureContext();
      if (!ctx) return;
      this.unlocked = true;
      if (ctx.state === "suspended") {
        ctx.resume()
          .then(() => {
            this._loadAllBuffers();
            if (this.musicEnabled) this._startBgm();
          })
          .catch(() => {});
      } else {
        this._loadAllBuffers();
        if (this.musicEnabled) this._startBgm();
      }
    },

    bindGestureUnlock() {
      if (this.listenersBound || typeof window === "undefined") return;
      this.listenersBound = true;
      const onGesture = () => {
        this.unlock();
      };
      ["pointerdown", "keydown", "touchstart", "mousedown"].forEach((ev) => {
        window.addEventListener(ev, onGesture, { passive: true });
      });
    },

    setMusicEnabled(enabled) {
      this.musicEnabled = !!enabled;
      writeFlag("mc_music_on", this.musicEnabled);
      this.unlock();
      if (this.bgmGain) {
        this.bgmGain.gain.value = this.musicEnabled ? 0.42 : 0;
      }
      if (this.musicEnabled) {
        this._startBgm();
      } else {
        this._stopBgm();
      }
      return this.musicEnabled;
    },

    setSfxEnabled(enabled) {
      this.sfxEnabled = !!enabled;
      writeFlag("mc_sfx_on", this.sfxEnabled);
      this.unlock();
      if (this.sfxGain) {
        this.sfxGain.gain.value = this.sfxEnabled ? 0.72 : 0;
      }
      return this.sfxEnabled;
    },

    toggleMusic() {
      return this.setMusicEnabled(!this.musicEnabled);
    },

    toggleSfx() {
      const next = this.setSfxEnabled(!this.sfxEnabled);
      if (next) this.playSfx("click");
      return next;
    },

    playSfx(name, opts) {
      if (!this.sfxEnabled || !this.unlocked || !this.ctx) return false;
      if (this.ctx.state === "suspended") return false;

      const now = Date.now();
      const cooldown = COOLDOWNS[name] || 80;
      if (this.lastPlayedAt[name] && now - this.lastPlayedAt[name] < cooldown) {
        return false;
      }
      if (this.activeSfxCount >= this.maxSfxVoices) {
        return false;
      }

      const bufferKey = name === "click" ? "switch" : name;
      const buffer = this.buffers[bufferKey];
      if (!buffer) return false;

      this.lastPlayedAt[name] = now;
      const src = this.ctx.createBufferSource();
      src.buffer = buffer;
      src.playbackRate.value = (opts && opts.rate) || (name === "click" ? 1.35 : 1.0);

      const voiceGain = this.ctx.createGain();
      voiceGain.gain.value = name === "click" ? 0.35 : (opts && opts.volume) || 0.85;
      src.connect(voiceGain);
      voiceGain.connect(this.sfxGain);

      this.activeSfxCount += 1;
      src.onended = () => {
        this.activeSfxCount = Math.max(0, this.activeSfxCount - 1);
      };
      src.start(0);
      return true;
    },
  };

  if (typeof window !== "undefined") {
    window.__monsoonAudio = api;
  }
  return api;
})();

gdjs.MonsoonEngine = gdjs.MonsoonEngine || {};

gdjs.MonsoonEngine.LEVELS = {
  1: {
    level: 1,
    sceneName: "Game Scene",
    nextScene: "Level 2",
    difficulty: "EASY",
    title: "Stormy Depot",
    totalSwitches: 6,
    timeLimit: 150,
    waterStartY: 680,
    waterRiseSpeed: 4.2,
    conveyorSpeed: 100,
    reverseEvery: 3,
    rotorSpeed: 130,
    bgTint: "255;255;255",
    waterTint: "255;255;255",
  },
  2: {
    level: 2,
    sceneName: "Level 2",
    nextScene: "Level 3",
    difficulty: "MEDIUM",
    title: "Surge Substation",
    totalSwitches: 7,
    timeLimit: 125,
    waterStartY: 690,
    waterRiseSpeed: 5.8,
    conveyorSpeed: 165,
    reverseEvery: 3,
    rotorSpeed: 210,
    bgTint: "205;215;255",
    waterTint: "190;225;255",
  },
  3: {
    level: 3,
    sceneName: "Level 3",
    nextScene: null,
    difficulty: "HARD",
    title: "Typhoon Core",
    totalSwitches: 8,
    timeLimit: 105,
    waterStartY: 700,
    waterRiseSpeed: 7.2,
    conveyorSpeed: 220,
    reverseEvery: 2,
    rotorSpeed: 290,
    bgTint: "255;195;215",
    waterTint: "170;210;255",
  },
};

gdjs.MonsoonEngine._hitTest = function (runtimeScene, nameA, listA, nameB, listB) {
  const mapA = Hashtable.newFrom({ [nameA]: [...listA] });
  const mapB = Hashtable.newFrom({ [nameB]: [...listB] });
  return gdjs.evtTools.object.hitBoxesCollisionTest(mapA, mapB, false, runtimeScene, false);
};

gdjs.MonsoonEngine._distTest = function (nameA, listA, nameB, listB, dist) {
  const mapA = Hashtable.newFrom({ [nameA]: [...listA] });
  const mapB = Hashtable.newFrom({ [nameB]: [...listB] });
  return gdjs.evtTools.object.distanceTest(mapA, mapB, dist, false);
};

gdjs.MonsoonEngine._getGameVar = function (runtimeScene, name) {
  return runtimeScene.getGame().getVariables().get(name);
};

gdjs.MonsoonEngine._getSceneVar = function (runtimeScene, name) {
  return runtimeScene.getScene().getVariables().get(name);
};

gdjs.MonsoonEngine._setPlayerControlActive = function (runtimeScene, active) {
  const players = runtimeScene.getObjects("Player");
  for (let i = 0; i < players.length; i++) {
    players[i].activateBehavior("PlatformerObject", active);
    players[i].activateBehavior("PlatformerMultitouchMapper", active);
  }
};

gdjs.MonsoonEngine._showToast = function (runtimeScene, text, durationSec) {
  const msgs = runtimeScene.getObjects("MessageText");
  for (let i = 0; i < msgs.length; i++) {
    msgs[i].getBehavior("Text").setText(text);
    msgs[i].hide(false);
  }
  runtimeScene._monsoonState.toastDuration = durationSec || 2.5;
  gdjs.evtTools.runtimeScene.resetTimer(runtimeScene, "GoalMsg");
};

gdjs.MonsoonEngine._syncAudioLabels = function (runtimeScene) {
  const mOn = gdjs.MonsoonAudio.musicEnabled;
  const sOn = gdjs.MonsoonAudio.sfxEnabled;

  const menuMusic = runtimeScene.getObjects("MenuMusicButton");
  for (let i = 0; i < menuMusic.length; i++) {
    menuMusic[i].SetLabelText(mOn ? "MUSIC: ON" : "MUSIC: OFF", null);
  }
  const menuSound = runtimeScene.getObjects("MenuSoundButton");
  for (let i = 0; i < menuSound.length; i++) {
    menuSound[i].SetLabelText(sOn ? "SOUND: ON" : "SOUND: OFF", null);
  }
  const hudMusic = runtimeScene.getObjects("HudMusicButton");
  for (let i = 0; i < hudMusic.length; i++) {
    hudMusic[i].SetLabelText(mOn ? "BGM: ON" : "BGM: OFF", null);
  }
  const hudSound = runtimeScene.getObjects("HudSoundButton");
  for (let i = 0; i < hudSound.length; i++) {
    hudSound[i].SetLabelText(sOn ? "SFX: ON" : "SFX: OFF", null);
  }
};

gdjs.MonsoonEngine._setGameplayHudVisible = function (runtimeScene, visible) {
  const names = [
    "HudBar",
    "ScoreCounter",
    "LevelText",
    "TimerText",
    "SwitchText",
    "HealthText",
    "HpBarBg",
    "HpBarFill",
    "HudMusicButton",
    "HudSoundButton",
  ];
  for (let n = 0; n < names.length; n++) {
    const objs = runtimeScene.getObjects(names[n]);
    for (let i = 0; i < objs.length; i++) {
      objs[i].hide(!visible);
    }
  }
  if (!visible) {
    const prompts = runtimeScene.getObjects("PromptText");
    for (let i = 0; i < prompts.length; i++) prompts[i].hide();
    const msgs = runtimeScene.getObjects("MessageText");
    for (let i = 0; i < msgs.length; i++) msgs[i].hide();
  }
};

gdjs.MonsoonEngine._startTransitionOut = function (runtimeScene, targetScene) {
  const state = runtimeScene._monsoonState;
  if (state.transitionMode === "fadeOut") return;
  state.transitionMode = "fadeOut";
  state.transitionTarget = targetScene;
  state.transitionAlpha = 0;
  gdjs.evtTools.camera.showLayer(runtimeScene, "Transition");
  const overlays = runtimeScene.getObjects("TransitionOverlay");
  for (let i = 0; i < overlays.length; i++) {
    overlays[i].hide(false);
    overlays[i].setOpacity(0);
  }
};

gdjs.MonsoonEngine._stepTransition = function (runtimeScene, dt) {
  const state = runtimeScene._monsoonState;
  if (!state || state.transitionMode === "none") return false;

  const overlays = runtimeScene.getObjects("TransitionOverlay");
  if (state.transitionMode === "fadeIn") {
    state.transitionAlpha = Math.max(0, state.transitionAlpha - (255 / 0.32) * dt);
    for (let i = 0; i < overlays.length; i++) {
      overlays[i].setOpacity(state.transitionAlpha);
      overlays[i].hide(state.transitionAlpha <= 1);
    }
    if (state.transitionAlpha <= 0) {
      state.transitionMode = "none";
      gdjs.evtTools.camera.hideLayer(runtimeScene, "Transition");
    }
    return false;
  }

  if (state.transitionMode === "fadeOut") {
    state.transitionAlpha = Math.min(255, state.transitionAlpha + (255 / 0.24) * dt);
    for (let i = 0; i < overlays.length; i++) {
      overlays[i].hide(false);
      overlays[i].setOpacity(state.transitionAlpha);
    }
    if (state.transitionAlpha >= 255) {
      const target = state.transitionTarget;
      state.transitionMode = "none";
      gdjs.evtTools.runtimeScene.replaceScene(runtimeScene, target, false);
    }
    return true;
  }
  return false;
};

gdjs.MonsoonEngine._animateButtonPulse = function (btn, elapsed, idlePulseAmp) {
  if (!btn) return;
  const hovered = btn.IsHovered(null);
  const pressed = btn.IsPressed(null);
  let targetScale = 1.0 + (idlePulseAmp ? Math.sin(elapsed * 3.0) * idlePulseAmp : 0);
  if (pressed) targetScale = 0.96;
  else if (hovered) targetScale = 1.05;
  btn.getBehavior("Scale").setScale(targetScale);
};

gdjs.MonsoonEngine._layoutResponsiveUI = function (runtimeScene) {
  const vw = runtimeScene.getViewportWidth();
  const vh = runtimeScene.getViewportHeight();
  const state = runtimeScene._monsoonState;
  const elapsed = state ? state.elapsed : 0;

  // Fullscreen overlays
  const fullBoxes = [
    ...runtimeScene.getObjects("DimOverlay"),
    ...runtimeScene.getObjects("TransitionOverlay"),
  ];
  for (let i = 0; i < fullBoxes.length; i++) {
    fullBoxes[i].setPosition(0, 0);
    fullBoxes[i].setWidth(vw);
    fullBoxes[i].setHeight(vh);
  }

  // Top HUD Bar
  const hudBars = runtimeScene.getObjects("HudBar");
  for (let i = 0; i < hudBars.length; i++) {
    hudBars[i].setPosition(0, 0);
    hudBars[i].setWidth(vw);
    hudBars[i].setHeight(76);
  }

  const scores = runtimeScene.getObjects("ScoreCounter");
  for (let i = 0; i < scores.length; i++) scores[i].setPosition(16, 12);

  const levels = runtimeScene.getObjects("LevelText");
  for (let i = 0; i < levels.length; i++) levels[i].setPosition(174, 14);

  const timers = runtimeScene.getObjects("TimerText");
  for (let i = 0; i < timers.length; i++) timers[i].setPosition(174, 44);

  const switches = runtimeScene.getObjects("SwitchText");
  for (let i = 0; i < switches.length; i++) switches[i].setPosition(Math.min(340, vw * 0.27), 44);

  const hudSound = runtimeScene.getObjects("HudSoundButton");
  for (let i = 0; i < hudSound.length; i++) hudSound[i].setPosition(vw - 116, 18);

  const hudMusic = runtimeScene.getObjects("HudMusicButton");
  for (let i = 0; i < hudMusic.length; i++) hudMusic[i].setPosition(vw - 228, 18);

  const hpBg = runtimeScene.getObjects("HpBarBg");
  for (let i = 0; i < hpBg.length; i++) hpBg[i].setPosition(Math.max(520, vw - 372), 18);

  const hpFill = runtimeScene.getObjects("HpBarFill");
  for (let i = 0; i < hpFill.length; i++) hpFill[i].setPosition(Math.max(522, vw - 370), 20);

  const healths = runtimeScene.getObjects("HealthText");
  for (let i = 0; i < healths.length; i++) healths[i].setPosition(Math.max(428, vw - 466), 16);

  const msgs = runtimeScene.getObjects("MessageText");
  for (let i = 0; i < msgs.length; i++) {
    const w = msgs[i].getWidth() || 860;
    msgs[i].setPosition((vw - w) / 2, 86);
  }

  const prompts = runtimeScene.getObjects("PromptText");
  for (let i = 0; i < prompts.length; i++) {
    const w = prompts[i].getWidth() || 600;
    prompts[i].setPosition((vw - w) / 2, Math.max(120, vh - 68));
  }

  // Main Menu layout (centered + subtle float)
  const panelW = Math.min(640, vw - 40);
  const panelH = Math.min(520, vh - 40);
  const panelX = (vw - panelW) / 2;
  const panelY = (vh - panelH) / 2;
  const menuPanels = runtimeScene.getObjects("MenuPanel");
  for (let i = 0; i < menuPanels.length; i++) {
    menuPanels[i].setPosition(panelX, panelY);
    menuPanels[i].setWidth(panelW);
    menuPanels[i].setHeight(panelH);
  }

  const titleFloat = Math.sin(elapsed * 2.2) * 5;
  const menuTitles = runtimeScene.getObjects("MenuTitle");
  for (let i = 0; i < menuTitles.length; i++) {
    const w = menuTitles[i].getWidth() || 920;
    menuTitles[i].setPosition((vw - w) / 2, panelY + 36 + titleFloat);
  }
  const menuGlows = runtimeScene.getObjects("MenuTitleGlow");
  for (let i = 0; i < menuGlows.length; i++) {
    const w = menuGlows[i].getWidth() || 920;
    menuGlows[i].setPosition((vw - w) / 2, panelY + 38 + titleFloat);
    menuGlows[i].setOpacity(115 + Math.sin(elapsed * 3.5) * 65);
  }

  const subs = runtimeScene.getObjects("MenuSubtitle");
  for (let i = 0; i < subs.length; i++) {
    const w = subs[i].getWidth() || 600;
    subs[i].setPosition((vw - w) / 2, panelY + 102);
  }
  const bests = runtimeScene.getObjects("MenuBestText");
  for (let i = 0; i < bests.length; i++) {
    const w = bests[i].getWidth() || 600;
    bests[i].setPosition((vw - w) / 2, panelY + 136);
  }

  const playBtns = runtimeScene.getObjects("PlayButton");
  for (let i = 0; i < playBtns.length; i++) {
    const w = playBtns[i].getWidth() || 300;
    playBtns[i].setPosition((vw - w) / 2, panelY + 190);
    gdjs.MonsoonEngine._animateButtonPulse(playBtns[i], elapsed, 0.025);
  }

  const instBtns = runtimeScene.getObjects("InstructionsButton");
  for (let i = 0; i < instBtns.length; i++) {
    const w = instBtns[i].getWidth() || 300;
    instBtns[i].setPosition((vw - w) / 2, panelY + 298);
    gdjs.MonsoonEngine._animateButtonPulse(instBtns[i], elapsed, 0);
  }

  const mMusic = runtimeScene.getObjects("MenuMusicButton");
  for (let i = 0; i < mMusic.length; i++) {
    mMusic[i].setPosition(vw / 2 - 210, panelY + 378);
    gdjs.MonsoonEngine._animateButtonPulse(mMusic[i], elapsed, 0);
  }
  const mSound = runtimeScene.getObjects("MenuSoundButton");
  for (let i = 0; i < mSound.length; i++) {
    mSound[i].setPosition(vw / 2 + 10, panelY + 378);
    gdjs.MonsoonEngine._animateButtonPulse(mSound[i], elapsed, 0);
  }

  // Instructions Modal layout
  const insW = Math.min(720, vw - 40);
  const insH = Math.min(520, vh - 40);
  const insX = (vw - insW) / 2;
  const insY = (vh - insH) / 2;
  const insPanels = runtimeScene.getObjects("InstructionsPanel");
  for (let i = 0; i < insPanels.length; i++) {
    insPanels[i].setPosition(insX, insY);
    insPanels[i].setWidth(insW);
    insPanels[i].setHeight(insH);
  }
  const insTitles = runtimeScene.getObjects("InstructionsTitle");
  for (let i = 0; i < insTitles.length; i++) {
    const w = insTitles[i].getWidth() || 600;
    insTitles[i].setPosition((vw - w) / 2, insY + 30);
  }
  const insBodies = runtimeScene.getObjects("InstructionsBody");
  for (let i = 0; i < insBodies.length; i++) {
    insBodies[i].setPosition(insX + 42, insY + 92);
    insBodies[i].setWidth(insW - 84);
  }
  const insBacks = runtimeScene.getObjects("InstructionsBackButton");
  for (let i = 0; i < insBacks.length; i++) {
    const w = insBacks[i].getWidth() || 220;
    insBacks[i].setPosition((vw - w) / 2, insY + insH - 86);
    gdjs.MonsoonEngine._animateButtonPulse(insBacks[i], elapsed, 0);
  }

  // GameOver, LevelComplete, Victory dialogs
  const dialogs = [
    ...runtimeScene.getObjects("GameOverDialog"),
    ...runtimeScene.getObjects("LevelCompleteDialog"),
    ...runtimeScene.getObjects("VictoryDialog"),
  ];
  for (let i = 0; i < dialogs.length; i++) {
    const w = dialogs[i].getWidth() || 600;
    const h = dialogs[i].getHeight() || 400;
    dialogs[i].setPosition((vw - w) / 2, (vh - h) / 2);
  }

  const goSubs = runtimeScene.getObjects("GameOverSubtext");
  for (let i = 0; i < goSubs.length; i++) {
    const w = goSubs[i].getWidth() || 600;
    goSubs[i].setPosition((vw - w) / 2, (vh - 370) / 2 + 216);
  }

  const vSubs = runtimeScene.getObjects("VictorySubtext");
  for (let i = 0; i < vSubs.length; i++) {
    const w = vSubs[i].getWidth() || 600;
    vSubs[i].setPosition((vw - w) / 2, (vh - 430) / 2 + 102);
  }

  // Animated decorative stars per layer
  const stars = runtimeScene.getObjects("DecorStar");
  for (let i = 0; i < stars.length; i++) {
    const s = stars[i];
    const layer = s.getLayer();
    const isLeft = i % 2 === 0;
    if (layer === "MainMenu") {
      s.setPosition(isLeft ? panelX + 36 : panelX + panelW - 68, panelY + 96);
    } else if (layer === "LevelComplete") {
      s.setPosition(isLeft ? vw / 2 - 270 : vw / 2 + 234, (vh - 400) / 2 + 38);
    } else if (layer === "Victory") {
      s.setPosition(isLeft ? vw / 2 - 270 : vw / 2 + 230, (vh - 430) / 2 + 34);
    }
    s.setAngle(Math.sin(elapsed * 2.0 + i) * 14);
    s.getBehavior("Scale").setScale(0.95 + 0.1 * Math.sin(elapsed * 3.5 + i));
  }

  const joysticks = runtimeScene.getObjects("MoveJoystick");
  for (let i = 0; i < joysticks.length; i++) joysticks[i].setPosition(150, vh - 140);

  const jumpBtns = runtimeScene.getObjects("JumpButton");
  for (let i = 0; i < jumpBtns.length; i++) jumpBtns[i].setPosition(vw - 170, vh - 140);
};

gdjs.MonsoonEngine._initScene = function (runtimeScene, cfg) {
  gdjs.MonsoonAudio.bindGestureUnlock();

  runtimeScene._monsoonState = {
    levelResult: "",
    dialogOpenElapsed: 0,
    elapsed: 0,
    waterOffset: 0,
    toastDuration: 2.5,
    showingInstructions: false,
    transitionMode: "fadeIn",
    transitionAlpha: 255,
    transitionTarget: null,
  };

  if (gdjs.evtTools.storage.elementExistsInJSONFile("Save", "BestScore")) {
    gdjs.evtTools.storage.readNumberFromJSONFile(
      "Save",
      "BestScore",
      runtimeScene,
      gdjs.MonsoonEngine._getGameVar(runtimeScene, "BestScore")
    );
  }

  gdjs.MonsoonEngine._getGameVar(runtimeScene, "CurrentLevel").setNumber(cfg.level);
  const totalScore = gdjs.MonsoonEngine._getGameVar(runtimeScene, "TotalScore").getAsNumber();
  const bestScore = gdjs.MonsoonEngine._getGameVar(runtimeScene, "BestScore").getAsNumber();
  gdjs.MonsoonEngine._getGameVar(runtimeScene, "LevelStartScore").setNumber(totalScore);

  gdjs.MonsoonEngine._getSceneVar(runtimeScene, "Powered").setBoolean(false);
  gdjs.MonsoonEngine._getSceneVar(runtimeScene, "WaterLevel").setNumber(cfg.waterStartY);
  gdjs.MonsoonEngine._getSceneVar(runtimeScene, "ConveyorDir").setNumber(1);
  gdjs.MonsoonEngine._getSceneVar(runtimeScene, "TimeLeft").setNumber(cfg.timeLimit);
  gdjs.MonsoonEngine._getSceneVar(runtimeScene, "Activations").setNumber(0);
  gdjs.MonsoonEngine._getSceneVar(runtimeScene, "TotalSwitches").setNumber(cfg.totalSwitches);
  gdjs.MonsoonEngine._getSceneVar(runtimeScene, "SwitchCount").setNumber(0);
  gdjs.MonsoonEngine._getSceneVar(runtimeScene, "Score").setNumber(0);
  gdjs.MonsoonEngine._getSceneVar(runtimeScene, "GameOver").setBoolean(false);
  gdjs.MonsoonEngine._getSceneVar(runtimeScene, "CoinPitch").setNumber(1);

  gdjs.evtTools.camera.hideLayer(runtimeScene, "GameOver");
  gdjs.evtTools.camera.hideLayer(runtimeScene, "LevelComplete");
  gdjs.evtTools.camera.hideLayer(runtimeScene, "Victory");
  gdjs.evtTools.camera.hideLayer(runtimeScene, "Instructions");
  gdjs.evtTools.camera.showLayer(runtimeScene, "Transition");

  const hudBars = runtimeScene.getObjects("HudBar");
  for (let i = 0; i < hudBars.length; i++) {
    hudBars[i].setColor("8;14;26");
    hudBars[i].setOpacity(185);
  }
  const hpBgs = runtimeScene.getObjects("HpBarBg");
  for (let i = 0; i < hpBgs.length; i++) {
    hpBgs[i].setOpacity(235);
  }
  const hpFills = runtimeScene.getObjects("HpBarFill");
  for (let i = 0; i < hpFills.length; i++) {
    hpFills[i].setColor("70;255;135");
    hpFills[i].setOpacity(255);
  }
  const dims = runtimeScene.getObjects("DimOverlay");
  for (let i = 0; i < dims.length; i++) {
    dims[i].setColor("8;12;24");
    dims[i].setOpacity(175);
  }
  const trans = runtimeScene.getObjects("TransitionOverlay");
  for (let i = 0; i < trans.length; i++) {
    trans[i].setColor("6;10;20");
    trans[i].setOpacity(255);
    trans[i].hide(false);
  }

  const bgs = runtimeScene.getObjects("Background");
  for (let i = 0; i < bgs.length; i++) bgs[i].setColor(cfg.bgTint);

  const waters = runtimeScene.getObjects("FloodWater");
  for (let i = 0; i < waters.length; i++) {
    waters[i].setY(cfg.waterStartY);
    waters[i].setColor(cfg.waterTint);
  }

  const flags = runtimeScene.getObjects("GoalFlag");
  for (let i = 0; i < flags.length; i++) {
    flags[i].getBehavior("Animation").setAnimationName("off");
  }

  const levers = runtimeScene.getObjects("SwitchLever");
  const sparks = runtimeScene.getObjects("Sparks");
  for (let i = 0; i < levers.length; i++) {
    levers[i].getBehavior("Animation").setAnimationName("idle");
    levers[i].getVariables().get("Activated").setBoolean(false);
    let closest = null;
    let bestDistSq = 120 * 120;
    const lx = levers[i].getX() + 32;
    const ly = levers[i].getY() + 10;
    for (let s = 0; s < sparks.length; s++) {
      const dx = sparks[s].getX() - lx;
      const dy = sparks[s].getY() - ly;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        closest = sparks[s];
      }
    }
    levers[i]._linkedSpark = closest;
    if (closest) closest.hide(false);
  }

  const coins = runtimeScene.getObjects("Coins");
  for (let i = 0; i < coins.length; i++) {
    coins[i]._baseX = coins[i].getX();
    coins[i]._baseY = coins[i].getY();
  }

  const rotors = runtimeScene.getObjects("Rotor");
  for (let i = 0; i < rotors.length; i++) {
    rotors[i]._baseX = rotors[i].getX();
    rotors[i]._baseY = rotors[i].getY();
  }

  // Hide legacy unlayered start screen objects in favor of MainMenu layer
  for (const oldName of ["TitleText", "StartButton"]) {
    const oldObjs = runtimeScene.getObjects(oldName);
    for (let i = 0; i < oldObjs.length; i++) oldObjs[i].hide();
  }

  const scoreCounters = runtimeScene.getObjects("ScoreCounter");
  for (let i = 0; i < scoreCounters.length; i++) scoreCounters[i].SetScore(totalScore, null);

  const levelTexts = runtimeScene.getObjects("LevelText");
  for (let i = 0; i < levelTexts.length; i++) {
    levelTexts[i].getBehavior("Text").setText("LVL " + cfg.level + "/3 • " + cfg.difficulty);
  }

  const menuBest = runtimeScene.getObjects("MenuBestText");
  for (let i = 0; i < menuBest.length; i++) {
    menuBest[i].getBehavior("Text").setText("BEST SCORE: " + bestScore);
  }

  gdjs.MonsoonEngine._syncAudioLabels(runtimeScene);

  const skipTitle = gdjs.MonsoonEngine._getGameVar(runtimeScene, "SkipTitle").getAsBoolean();
  if (skipTitle) {
    gdjs.MonsoonEngine._getSceneVar(runtimeScene, "GameStarted").setBoolean(true);
    gdjs.evtTools.camera.hideLayer(runtimeScene, "MainMenu");
    gdjs.evtTools.camera.showLayer(runtimeScene, "MobileControls");
    gdjs.MonsoonEngine._setGameplayHudVisible(runtimeScene, true);
    gdjs.MonsoonEngine._setPlayerControlActive(runtimeScene, true);
    gdjs.MonsoonEngine._showToast(
      runtimeScene,
      "LEVEL " + cfg.level + ": " + cfg.title.toUpperCase() + " (" + cfg.difficulty + ") - Flip " + cfg.totalSwitches + " switches!",
      3.0
    );
  } else {
    gdjs.MonsoonEngine._getSceneVar(runtimeScene, "GameStarted").setBoolean(false);
    gdjs.evtTools.camera.showLayer(runtimeScene, "MainMenu");
    gdjs.evtTools.camera.hideLayer(runtimeScene, "MobileControls");
    gdjs.MonsoonEngine._setGameplayHudVisible(runtimeScene, false);
    gdjs.MonsoonEngine._setPlayerControlActive(runtimeScene, false);
  }

  gdjs.MonsoonEngine._layoutResponsiveUI(runtimeScene);
};

gdjs.MonsoonEngine._animateAmbientWorld = function (runtimeScene, dt) {
  const state = runtimeScene._monsoonState;
  state.elapsed += dt;

  state.waterOffset = (state.waterOffset + 35 * dt) % 64;
  const waters = runtimeScene.getObjects("FloodWater");
  for (let i = 0; i < waters.length; i++) {
    waters[i].setXOffset(state.waterOffset);
  }

  const coins = runtimeScene.getObjects("Coins");
  for (let i = 0; i < coins.length; i++) {
    if (coins[i]._baseY !== undefined) {
      coins[i].setY(coins[i]._baseY + Math.sin(state.elapsed * 3.5 + coins[i]._baseX * 0.02) * 5);
    }
    coins[i].getBehavior("Scale").setScale(1.0 + 0.06 * Math.sin(state.elapsed * 4.0 + i));
  }
};

gdjs.MonsoonEngine._handleMainMenu = function (runtimeScene, cfg, dt) {
  gdjs.MonsoonEngine._animateAmbientWorld(runtimeScene, dt);
  const state = runtimeScene._monsoonState;

  if (state.showingInstructions) {
    const backBtns = runtimeScene.getObjects("InstructionsBackButton");
    let closeIns =
      gdjs.evtTools.input.wasKeyJustPressed(runtimeScene, "Escape") ||
      gdjs.evtTools.input.wasKeyJustPressed(runtimeScene, "Return") ||
      gdjs.evtTools.input.wasKeyJustPressed(runtimeScene, "Space");
    for (let i = 0; i < backBtns.length; i++) {
      if (backBtns[i].IsClicked(null)) closeIns = true;
    }
    if (closeIns) {
      gdjs.MonsoonAudio.unlock();
      gdjs.MonsoonAudio.playSfx("click");
      state.showingInstructions = false;
      gdjs.evtTools.camera.hideLayer(runtimeScene, "Instructions");
      gdjs.evtTools.camera.showLayer(runtimeScene, "MainMenu");
    }
    return;
  }

  // Audio buttons on Main Menu
  const mMusic = runtimeScene.getObjects("MenuMusicButton");
  for (let i = 0; i < mMusic.length; i++) {
    if (mMusic[i].IsClicked(null)) {
      gdjs.MonsoonAudio.toggleMusic();
      gdjs.MonsoonAudio.playSfx("click");
      gdjs.MonsoonEngine._syncAudioLabels(runtimeScene);
    }
  }
  const mSound = runtimeScene.getObjects("MenuSoundButton");
  for (let i = 0; i < mSound.length; i++) {
    if (mSound[i].IsClicked(null)) {
      gdjs.MonsoonAudio.toggleSfx();
      gdjs.MonsoonEngine._syncAudioLabels(runtimeScene);
    }
  }

  // Instructions button
  const insBtns = runtimeScene.getObjects("InstructionsButton");
  for (let i = 0; i < insBtns.length; i++) {
    if (insBtns[i].IsClicked(null)) {
      gdjs.MonsoonAudio.unlock();
      gdjs.MonsoonAudio.playSfx("click");
      state.showingInstructions = true;
      gdjs.evtTools.camera.hideLayer(runtimeScene, "MainMenu");
      gdjs.evtTools.camera.showLayer(runtimeScene, "Instructions");
      return;
    }
  }

  // Play button
  const playBtns = runtimeScene.getObjects("PlayButton");
  let startGame =
    gdjs.evtTools.input.wasKeyJustPressed(runtimeScene, "Return") ||
    gdjs.evtTools.input.wasKeyJustPressed(runtimeScene, "Space");
  for (let i = 0; i < playBtns.length; i++) {
    if (playBtns[i].IsClicked(null)) startGame = true;
  }

  if (!startGame) return;

  gdjs.MonsoonAudio.unlock();
  gdjs.MonsoonAudio.playSfx("switch");
  gdjs.MonsoonEngine._getSceneVar(runtimeScene, "GameStarted").setBoolean(true);
  gdjs.evtTools.camera.hideLayer(runtimeScene, "MainMenu");
  gdjs.evtTools.camera.hideLayer(runtimeScene, "Instructions");
  gdjs.evtTools.camera.showLayer(runtimeScene, "MobileControls");
  gdjs.MonsoonEngine._setGameplayHudVisible(runtimeScene, true);
  gdjs.MonsoonEngine._setPlayerControlActive(runtimeScene, true);
  gdjs.MonsoonEngine._syncAudioLabels(runtimeScene);
  gdjs.MonsoonEngine._showToast(
    runtimeScene,
    "LEVEL " + cfg.level + ": " + cfg.title.toUpperCase() + " (" + cfg.difficulty + ") - Flip " + cfg.totalSwitches + " switches [E]!",
    2.8
  );
};

gdjs.MonsoonEngine._saveBestScoreIfNeeded = function (runtimeScene, finalTotalScore) {
  const bestVar = gdjs.MonsoonEngine._getGameVar(runtimeScene, "BestScore");
  if (finalTotalScore > bestVar.getAsNumber()) {
    bestVar.setNumber(finalTotalScore);
    gdjs.evtTools.storage.writeNumberInJSONFile("Save", "BestScore", finalTotalScore);
  }
  return bestVar.getAsNumber();
};

gdjs.MonsoonEngine._triggerGameOver = function (runtimeScene, cfg, titleText) {
  const state = runtimeScene._monsoonState;
  state.levelResult = "lost";
  state.dialogOpenElapsed = 0;

  gdjs.MonsoonAudio.playSfx("gameover");
  gdjs.MonsoonEngine._getSceneVar(runtimeScene, "GameOver").setBoolean(true);
  gdjs.MonsoonEngine._setPlayerControlActive(runtimeScene, false);

  const prompts = runtimeScene.getObjects("PromptText");
  for (let i = 0; i < prompts.length; i++) prompts[i].hide();
  const msgs = runtimeScene.getObjects("MessageText");
  for (let i = 0; i < msgs.length; i++) msgs[i].hide();

  const totalScore =
    gdjs.MonsoonEngine._getGameVar(runtimeScene, "TotalScore").getAsNumber() +
    gdjs.MonsoonEngine._getSceneVar(runtimeScene, "Score").getAsNumber();
  const bestScore = gdjs.MonsoonEngine._saveBestScoreIfNeeded(runtimeScene, totalScore);

  const goSubs = runtimeScene.getObjects("GameOverSubtext");
  for (let i = 0; i < goSubs.length; i++) {
    goSubs[i].getBehavior("Text").setText("LEVEL " + cfg.level + " • " + cfg.title.toUpperCase());
  }

  const dialogs = runtimeScene.getObjects("GameOverDialog");
  for (let i = 0; i < dialogs.length; i++) {
    dialogs[i].SetScore(totalScore, null);
    dialogs[i].SetBestScore(bestScore, null);
    dialogs[i].SetTitle(titleText, null);
    dialogs[i].TweenIn(null);
  }

  gdjs.evtTools.camera.showLayer(runtimeScene, "GameOver");
  gdjs.evtTools.camera.hideLayer(runtimeScene, "MobileControls");
};

gdjs.MonsoonEngine._triggerLevelWin = function (runtimeScene, cfg) {
  const state = runtimeScene._monsoonState;
  state.levelResult = "won";
  state.dialogOpenElapsed = 0;

  const timeBonus = Math.floor(gdjs.MonsoonEngine._getSceneVar(runtimeScene, "TimeLeft").getAsNumber()) * 5;
  const scoreVar = gdjs.MonsoonEngine._getSceneVar(runtimeScene, "Score");
  scoreVar.add(timeBonus);

  const newTotalScore =
    gdjs.MonsoonEngine._getGameVar(runtimeScene, "TotalScore").getAsNumber() +
    scoreVar.getAsNumber();
  gdjs.MonsoonEngine._getGameVar(runtimeScene, "TotalScore").setNumber(newTotalScore);

  const bestScore = gdjs.MonsoonEngine._saveBestScoreIfNeeded(runtimeScene, newTotalScore);

  const scoreCounters = runtimeScene.getObjects("ScoreCounter");
  for (let i = 0; i < scoreCounters.length; i++) scoreCounters[i].SetScore(newTotalScore, null);

  gdjs.MonsoonEngine._getSceneVar(runtimeScene, "GameOver").setBoolean(true);
  gdjs.MonsoonEngine._setPlayerControlActive(runtimeScene, false);

  const prompts = runtimeScene.getObjects("PromptText");
  for (let i = 0; i < prompts.length; i++) prompts[i].hide();
  const msgs = runtimeScene.getObjects("MessageText");
  for (let i = 0; i < msgs.length; i++) msgs[i].hide();

  if (cfg.level < 3) {
    gdjs.MonsoonAudio.playSfx("level_complete");
    const dialogs = runtimeScene.getObjects("LevelCompleteDialog");
    for (let i = 0; i < dialogs.length; i++) {
      dialogs[i].SetScore(newTotalScore, null);
      dialogs[i].SetBestScore(bestScore, null);
      dialogs[i].SetTitle("LEVEL " + cfg.level + " COMPLETE!", null);
      dialogs[i].TweenIn(null);
    }
    gdjs.evtTools.camera.showLayer(runtimeScene, "LevelComplete");
  } else {
    gdjs.MonsoonAudio.playSfx("victory");
    const dialogs = runtimeScene.getObjects("VictoryDialog");
    for (let i = 0; i < dialogs.length; i++) {
      dialogs[i].SetScore(newTotalScore, null);
      dialogs[i].SetBestScore(bestScore, null);
      dialogs[i].SetTitle("VICTORY!", null);
      dialogs[i].TweenIn(null);
    }
    gdjs.evtTools.camera.showLayer(runtimeScene, "Victory");
  }
  gdjs.evtTools.camera.hideLayer(runtimeScene, "MobileControls");
};

gdjs.MonsoonEngine._handleHUD = function (runtimeScene, cfg) {
  const state = runtimeScene._monsoonState;
  const totalScore =
    gdjs.MonsoonEngine._getGameVar(runtimeScene, "TotalScore").getAsNumber() +
    gdjs.MonsoonEngine._getSceneVar(runtimeScene, "Score").getAsNumber();
  const timeLeft = Math.max(0, Math.floor(gdjs.MonsoonEngine._getSceneVar(runtimeScene, "TimeLeft").getAsNumber()));
  const switchCount = gdjs.MonsoonEngine._getSceneVar(runtimeScene, "SwitchCount").getAsNumber();
  const powered = gdjs.MonsoonEngine._getSceneVar(runtimeScene, "Powered").getAsBoolean();
  const conveyorDir = gdjs.MonsoonEngine._getSceneVar(runtimeScene, "ConveyorDir").getAsNumber();

  // HUD audio toggle buttons
  const hudMusic = runtimeScene.getObjects("HudMusicButton");
  for (let i = 0; i < hudMusic.length; i++) {
    if (hudMusic[i].IsClicked(null)) {
      gdjs.MonsoonAudio.toggleMusic();
      gdjs.MonsoonAudio.playSfx("click");
      gdjs.MonsoonEngine._syncAudioLabels(runtimeScene);
    }
  }
  const hudSound = runtimeScene.getObjects("HudSoundButton");
  for (let i = 0; i < hudSound.length; i++) {
    if (hudSound[i].IsClicked(null)) {
      gdjs.MonsoonAudio.toggleSfx();
      gdjs.MonsoonEngine._syncAudioLabels(runtimeScene);
    }
  }

  const scoreCounters = runtimeScene.getObjects("ScoreCounter");
  for (let i = 0; i < scoreCounters.length; i++) scoreCounters[i].SetScore(totalScore, null);

  const timers = runtimeScene.getObjects("TimerText");
  for (let i = 0; i < timers.length; i++) {
    timers[i].getBehavior("Text").setText("TIME: " + timeLeft + "s");
    timers[i].setColor(timeLeft <= 20 ? "255;95;95" : "255;255;255");
    timers[i].getBehavior("Scale").setScale(timeLeft <= 20 ? 1.0 + 0.05 * Math.sin(state.elapsed * 8) : 1.0);
  }

  const dirGlyph = conveyorDir >= 0 ? ">>>" : "<<<";
  const switches = runtimeScene.getObjects("SwitchText");
  for (let i = 0; i < switches.length; i++) {
    if (powered) {
      switches[i].getBehavior("Text").setText("SWITCHES: " + switchCount + "/" + cfg.totalSwitches + "  POWER: ON!");
      switches[i].setColor("110;255;145");
    } else {
      switches[i].getBehavior("Text").setText("SWITCHES: " + switchCount + "/" + cfg.totalSwitches + "  BELT: " + dirGlyph);
      switches[i].setColor("255;235;95");
    }
  }

  const players = runtimeScene.getObjects("Player");
  const healths = runtimeScene.getObjects("HealthText");
  const hpFills = runtimeScene.getObjects("HpBarFill");
  if (players.length > 0) {
    const hp = Math.max(0, Math.ceil(players[0].getBehavior("Health").Health(null)));
    const hpColor = hp > 60 ? "102;255;153" : hp > 33 ? "255;215;85" : "255;95;95";
    for (let i = 0; i < healths.length; i++) {
      healths[i].getBehavior("Text").setText("HP: " + hp + "%");
      healths[i].setColor(hpColor);
    }
    const barW = Math.max(1, Math.round((hp / 100) * 130));
    for (let i = 0; i < hpFills.length; i++) {
      hpFills[i].setWidth(hp > 0 ? barW : 0);
      hpFills[i].setColor(hpColor);
      hpFills[i].hide(hp <= 0);
    }
  }
};

gdjs.MonsoonEngine._handleGameplay = function (runtimeScene, cfg, dt) {
  gdjs.MonsoonEngine._animateAmbientWorld(runtimeScene, dt);
  const state = runtimeScene._monsoonState;

  const players = runtimeScene.getObjects("Player");
  if (players.length === 0) return;
  const player = players[0];

  // WASD + Arrows support + sprite facing
  const plat = player.getBehavior("PlatformerObject");
  const leftDown =
    gdjs.evtTools.input.isKeyPressed(runtimeScene, "Left") ||
    gdjs.evtTools.input.isKeyPressed(runtimeScene, "a");
  const rightDown =
    gdjs.evtTools.input.isKeyPressed(runtimeScene, "Right") ||
    gdjs.evtTools.input.isKeyPressed(runtimeScene, "d");

  if (gdjs.evtTools.input.isKeyPressed(runtimeScene, "a")) plat.simulateLeftKey();
  if (gdjs.evtTools.input.isKeyPressed(runtimeScene, "d")) plat.simulateRightKey();
  if (gdjs.evtTools.input.isKeyPressed(runtimeScene, "w")) plat.simulateJumpKey();

  if (leftDown && !rightDown) player.getBehavior("Flippable").flipX(true);
  else if (rightDown && !leftDown) player.getBehavior("Flippable").flipX(false);

  // Toast timeout
  if (gdjs.evtTools.runtimeScene.getTimerElapsedTimeInSecondsOrNaN(runtimeScene, "GoalMsg") > state.toastDuration) {
    const msgs = runtimeScene.getObjects("MessageText");
    for (let i = 0; i < msgs.length; i++) msgs[i].hide();
    gdjs.evtTools.runtimeScene.removeTimer(runtimeScene, "GoalMsg");
  }

  // Coin pitch decay + pickup
  if (gdjs.evtTools.runtimeScene.getTimerElapsedTimeInSecondsOrNaN(runtimeScene, "Coin_PitchTimer") > 1) {
    gdjs.MonsoonEngine._getSceneVar(runtimeScene, "CoinPitch").setNumber(gdjs.randomFloatInRange(0.85, 1.0));
    gdjs.evtTools.runtimeScene.removeTimer(runtimeScene, "Coin_PitchTimer");
  }

  const coins = runtimeScene.getObjects("Coins");
  const coinHits = [];
  for (let i = 0; i < coins.length; i++) {
    if (gdjs.MonsoonEngine._hitTest(runtimeScene, "Player", players, "Coins", [coins[i]])) {
      coinHits.push(coins[i]);
    }
  }
  if (coinHits.length > 0) {
    const pitchVar = gdjs.MonsoonEngine._getSceneVar(runtimeScene, "CoinPitch");
    for (let i = 0; i < coinHits.length; i++) {
      coinHits[i].deleteFromScene(runtimeScene);
      gdjs.MonsoonAudio.playSfx("coin", { rate: Math.min(1.5, pitchVar.getAsNumber()) });
      pitchVar.add(0.06);
      gdjs.MonsoonEngine._getSceneVar(runtimeScene, "Score").add(50);
    }
    gdjs.evtTools.runtimeScene.resetTimer(runtimeScene, "Coin_PitchTimer");
  }

  // SwitchLevers proximity prompt & interaction
  const levers = runtimeScene.getObjects("SwitchLever");
  const nearLever = gdjs.MonsoonEngine._distTest("Player", players, "SwitchLever", levers, 115);

  const prompts = runtimeScene.getObjects("PromptText");
  for (let i = 0; i < prompts.length; i++) {
    if (nearLever) {
      prompts[i].getBehavior("Text").setText("[E] FLIP SWITCH");
      prompts[i].hide(false);
    } else {
      prompts[i].hide();
    }
  }

  const flipPressed =
    gdjs.evtTools.input.wasKeyJustPressed(runtimeScene, "e") ||
    gdjs.evtTools.input.wasKeyJustPressed(runtimeScene, "f");

  if (nearLever && flipPressed) {
    const nearestList = [...levers];
    const nearestMap = Hashtable.newFrom({ SwitchLever: nearestList });
    gdjs.evtTools.object.pickNearestObject(nearestMap, player.getPointX(""), player.getPointY(""));
    if (nearestList.length > 0) {
      const lever = nearestList[0];
      const actVar = lever.getVariables().get("Activated");
      const wasActive = actVar.getAsBoolean();
      const switchCountVar = gdjs.MonsoonEngine._getSceneVar(runtimeScene, "SwitchCount");
      const activationsVar = gdjs.MonsoonEngine._getSceneVar(runtimeScene, "Activations");
      const scoreVar = gdjs.MonsoonEngine._getSceneVar(runtimeScene, "Score");

      if (!wasActive) {
        actVar.setBoolean(true);
        lever.getBehavior("Animation").setAnimationName("right");
        if (lever._linkedSpark) lever._linkedSpark.hide(true);
        switchCountVar.add(1);
        activationsVar.add(1);
        scoreVar.add(200);
        lever.getBehavior("Tween").addObjectScaleTween3(
          "pop",
          1.4,
          runtimeScene.getGame().getNamedEasingsManager().resolve("easeOutQuad", ""),
          0.2,
          false,
          true
        );
        gdjs.MonsoonAudio.playSfx("switch", { rate: 1.0 });
      } else {
        actVar.setBoolean(false);
        lever.getBehavior("Animation").setAnimationName("left");
        if (lever._linkedSpark) lever._linkedSpark.hide(false);
        switchCountVar.sub(1);
        activationsVar.add(1);
        scoreVar.add(20);
        gdjs.MonsoonAudio.playSfx("switch", { rate: 0.78 });
      }

      if (activationsVar.getAsNumber() % cfg.reverseEvery === 0) {
        gdjs.MonsoonEngine._getSceneVar(runtimeScene, "ConveyorDir").mul(-1);
        gdjs.MonsoonEngine._showToast(runtimeScene, "ZAP! Conveyors reversed!", 2.0);
      }
    }
  }

  // Power on gate once all required switches are flipped
  const poweredVar = gdjs.MonsoonEngine._getSceneVar(runtimeScene, "Powered");
  const switchCount = gdjs.MonsoonEngine._getSceneVar(runtimeScene, "SwitchCount").getAsNumber();
  const flags = runtimeScene.getObjects("GoalFlag");
  if (switchCount >= cfg.totalSwitches && !poweredVar.getAsBoolean()) {
    poweredVar.setBoolean(true);
    gdjs.MonsoonEngine._getSceneVar(runtimeScene, "Score").add(500);
    for (let i = 0; i < flags.length; i++) {
      flags[i].getBehavior("Animation").setAnimationName("green");
    }
    gdjs.MonsoonAudio.playSfx("switch", { rate: 1.25 });
    gdjs.MonsoonEngine._showToast(runtimeScene, "POWER ON! Run to the green flag at the far right!", 3.0);
  }
  if (poweredVar.getAsBoolean()) {
    for (let i = 0; i < flags.length; i++) {
      flags[i].getBehavior("Scale").setScale(1.0 + 0.06 * Math.sin(state.elapsed * 5.0));
    }
  }

  // Conveyors
  const conveyors = runtimeScene.getObjects("Conveyor");
  const convDir = gdjs.MonsoonEngine._getSceneVar(runtimeScene, "ConveyorDir").getAsNumber();
  for (let i = 0; i < conveyors.length; i++) {
    conveyors[i].getBehavior("Flippable").flipX(convDir < 0);
  }
  if (gdjs.MonsoonEngine._hitTest(runtimeScene, "Player", players, "Conveyor", conveyors)) {
    player.setX(player.getX() + convDir * cfg.conveyorSpeed * dt);
  }

  // Rotors: spin, patrol (Level 2 & 3), and damage player
  const rotors = runtimeScene.getObjects("Rotor");
  for (let i = 0; i < rotors.length; i++) {
    const r = rotors[i];
    r.rotate(cfg.rotorSpeed * dt, runtimeScene);
    const axis = r.getVariables().get("PatrolAxis").getAsString();
    const range = r.getVariables().get("PatrolRange").getAsNumber();
    const speed = r.getVariables().get("PatrolSpeed").getAsNumber();
    const phase = r.getVariables().get("PatrolPhase").getAsNumber();
    if (range > 0 && speed > 0) {
      const offset = Math.sin(state.elapsed * speed + phase) * range;
      if (axis === "x") r.setX(r._baseX + offset);
      else if (axis === "y") r.setY(r._baseY + offset);
    }
  }

  if (gdjs.MonsoonEngine._hitTest(runtimeScene, "Player", players, "Rotor", rotors)) {
    const invulnVar = player.getVariables().get("Invuln");
    if (!invulnVar.getAsBoolean()) {
      player.getBehavior("Health").Hit(34, false, false, null);
      player.getBehavior("Flash").Flash(0.5, null);
      invulnVar.setBoolean(true);
      player.resetTimer("invuln");
      gdjs.MonsoonAudio.playSfx("damage");
    }
  }
  if (player.getTimerElapsedTimeInSecondsOrNaN("invuln") > 1.2) {
    player.getVariables().get("Invuln").setBoolean(false);
  }

  // Rising flood water, rain tracking, timer
  const waterLevelVar = gdjs.MonsoonEngine._getSceneVar(runtimeScene, "WaterLevel");
  waterLevelVar.sub(cfg.waterRiseSpeed * dt);
  const waterY = waterLevelVar.getAsNumber();

  const waters = runtimeScene.getObjects("FloodWater");
  for (let i = 0; i < waters.length; i++) waters[i].setY(waterY);

  const rains = runtimeScene.getObjects("Rain");
  for (let i = 0; i < rains.length; i++) {
    rains[i].setX(player.getPointX(""));
    rains[i].setY(player.getPointY("") - 250);
  }

  const timeVar = gdjs.MonsoonEngine._getSceneVar(runtimeScene, "TimeLeft");
  timeVar.sub(dt);

  gdjs.MonsoonEngine._handleHUD(runtimeScene, cfg);

  // Lose checks
  if (timeVar.getAsNumber() <= 0) {
    timeVar.setNumber(0);
    gdjs.MonsoonEngine._handleHUD(runtimeScene, cfg);
    gdjs.MonsoonEngine._triggerGameOver(runtimeScene, cfg, "GAME OVER - TIME UP!");
    return;
  }

  if (
    gdjs.MonsoonEngine._hitTest(runtimeScene, "Player", players, "FloodWater", waters) ||
    player.getY() > waterY + 20
  ) {
    gdjs.MonsoonEngine._triggerGameOver(runtimeScene, cfg, "GAME OVER - FLOODED!");
    return;
  }

  if (player.getBehavior("Health").IsDead(null)) {
    gdjs.MonsoonEngine._triggerGameOver(runtimeScene, cfg, "GAME OVER - ZAPPED!");
    return;
  }

  // Win check at GoalFlag
  if (gdjs.MonsoonEngine._hitTest(runtimeScene, "Player", players, "GoalFlag", flags)) {
    if (poweredVar.getAsBoolean()) {
      gdjs.MonsoonEngine._triggerLevelWin(runtimeScene, cfg);
    } else {
      gdjs.MonsoonEngine._showToast(
        runtimeScene,
        "Gate needs power! Switches: " + switchCount + "/" + cfg.totalSwitches,
        2.0
      );
    }
  }
};

gdjs.MonsoonEngine._handleEndScreenButtons = function (runtimeScene, cfg, dt) {
  const state = runtimeScene._monsoonState;
  state.elapsed += dt;
  state.dialogOpenElapsed += dt;
  if (state.dialogOpenElapsed < 0.35) return;

  const enterOrSpace =
    gdjs.evtTools.input.wasKeyJustPressed(runtimeScene, "Return") ||
    gdjs.evtTools.input.wasKeyJustPressed(runtimeScene, "Space");

  if (state.levelResult === "lost") {
    const goDialogs = runtimeScene.getObjects("GameOverDialog");
    let restartClicked = enterOrSpace || gdjs.evtTools.input.wasKeyJustPressed(runtimeScene, "r");
    let menuClicked = false;
    for (let i = 0; i < goDialogs.length; i++) {
      if (goDialogs[i].IsRestartClicked(null)) restartClicked = true;
      if (goDialogs[i].IsBackClicked(null)) menuClicked = true;
    }

    if (restartClicked) {
      gdjs.MonsoonAudio.playSfx("click");
      const startScore = gdjs.MonsoonEngine._getGameVar(runtimeScene, "LevelStartScore").getAsNumber();
      gdjs.MonsoonEngine._getGameVar(runtimeScene, "TotalScore").setNumber(startScore);
      gdjs.MonsoonEngine._getGameVar(runtimeScene, "SkipTitle").setBoolean(true);
      gdjs.MonsoonEngine._startTransitionOut(runtimeScene, cfg.sceneName);
    } else if (menuClicked) {
      gdjs.MonsoonAudio.playSfx("click");
      gdjs.MonsoonEngine._getGameVar(runtimeScene, "CurrentLevel").setNumber(1);
      gdjs.MonsoonEngine._getGameVar(runtimeScene, "TotalScore").setNumber(0);
      gdjs.MonsoonEngine._getGameVar(runtimeScene, "LevelStartScore").setNumber(0);
      gdjs.MonsoonEngine._getGameVar(runtimeScene, "SkipTitle").setBoolean(false);
      gdjs.MonsoonEngine._startTransitionOut(runtimeScene, "Game Scene");
    }
    return;
  }

  if (state.levelResult === "won" && cfg.level < 3) {
    const lcDialogs = runtimeScene.getObjects("LevelCompleteDialog");
    let nextClicked = enterOrSpace;
    let restartClicked = false;
    for (let i = 0; i < lcDialogs.length; i++) {
      if (lcDialogs[i].IsNextClicked(null)) nextClicked = true;
      if (lcDialogs[i].IsRestartClicked(null)) restartClicked = true;
    }

    if (nextClicked) {
      gdjs.MonsoonAudio.playSfx("click");
      const totalScore = gdjs.MonsoonEngine._getGameVar(runtimeScene, "TotalScore").getAsNumber();
      gdjs.MonsoonEngine._getGameVar(runtimeScene, "CurrentLevel").setNumber(cfg.level + 1);
      gdjs.MonsoonEngine._getGameVar(runtimeScene, "LevelStartScore").setNumber(totalScore);
      gdjs.MonsoonEngine._getGameVar(runtimeScene, "SkipTitle").setBoolean(true);
      gdjs.MonsoonEngine._startTransitionOut(runtimeScene, cfg.nextScene);
    } else if (restartClicked) {
      gdjs.MonsoonAudio.playSfx("click");
      const startScore = gdjs.MonsoonEngine._getGameVar(runtimeScene, "LevelStartScore").getAsNumber();
      gdjs.MonsoonEngine._getGameVar(runtimeScene, "TotalScore").setNumber(startScore);
      gdjs.MonsoonEngine._getGameVar(runtimeScene, "SkipTitle").setBoolean(true);
      gdjs.MonsoonEngine._startTransitionOut(runtimeScene, cfg.sceneName);
    }
    return;
  }

  if (state.levelResult === "won" && cfg.level === 3) {
    const vDialogs = runtimeScene.getObjects("VictoryDialog");
    let playAgainClicked = enterOrSpace;
    let menuClicked = false;
    for (let i = 0; i < vDialogs.length; i++) {
      if (vDialogs[i].IsNextClicked(null)) playAgainClicked = true;
      if (vDialogs[i].IsRestartClicked(null)) menuClicked = true;
    }

    if (playAgainClicked) {
      gdjs.MonsoonAudio.playSfx("click");
      gdjs.MonsoonEngine._getGameVar(runtimeScene, "CurrentLevel").setNumber(1);
      gdjs.MonsoonEngine._getGameVar(runtimeScene, "TotalScore").setNumber(0);
      gdjs.MonsoonEngine._getGameVar(runtimeScene, "LevelStartScore").setNumber(0);
      gdjs.MonsoonEngine._getGameVar(runtimeScene, "SkipTitle").setBoolean(true);
      gdjs.MonsoonEngine._startTransitionOut(runtimeScene, "Game Scene");
    } else if (menuClicked) {
      gdjs.MonsoonAudio.playSfx("click");
      gdjs.MonsoonEngine._getGameVar(runtimeScene, "CurrentLevel").setNumber(1);
      gdjs.MonsoonEngine._getGameVar(runtimeScene, "TotalScore").setNumber(0);
      gdjs.MonsoonEngine._getGameVar(runtimeScene, "LevelStartScore").setNumber(0);
      gdjs.MonsoonEngine._getGameVar(runtimeScene, "SkipTitle").setBoolean(false);
      gdjs.MonsoonEngine._startTransitionOut(runtimeScene, "Game Scene");
    }
  }
};

gdjs.MonsoonEngine.runScene = function (runtimeScene, levelNumber) {
  runtimeScene.getOnceTriggers().startNewFrame();
  const cfg = gdjs.MonsoonEngine.LEVELS[levelNumber] || gdjs.MonsoonEngine.LEVELS[1];

  if (gdjs.evtTools.runtimeScene.sceneJustBegins(runtimeScene)) {
    gdjs.MonsoonEngine._initScene(runtimeScene, cfg);
  }

  gdjs.MonsoonEngine._layoutResponsiveUI(runtimeScene);

  const dt = gdjs.evtTools.runtimeScene.getElapsedTimeInSeconds(runtimeScene);
  if (gdjs.MonsoonEngine._stepTransition(runtimeScene, dt)) {
    return;
  }

  const started = gdjs.MonsoonEngine._getSceneVar(runtimeScene, "GameStarted").getAsBoolean();
  const gameOver = gdjs.MonsoonEngine._getSceneVar(runtimeScene, "GameOver").getAsBoolean();

  if (!started) {
    gdjs.MonsoonEngine._handleMainMenu(runtimeScene, cfg, dt);
    return;
  }

  if (!gameOver) {
    gdjs.MonsoonEngine._handleGameplay(runtimeScene, cfg, dt);
    return;
  }

  gdjs.MonsoonEngine._handleEndScreenButtons(runtimeScene, cfg, dt);
};

// Level 1 ("Game Scene") entry point
gdjs.Game_32SceneCode = {
  localVariables: [],
  idToCallbackMap: new Map(),
  func: function (runtimeScene) {
    gdjs.MonsoonEngine.runScene(runtimeScene, 1);
  },
};
gdjs["Game_32SceneCode"] = gdjs.Game_32SceneCode;
