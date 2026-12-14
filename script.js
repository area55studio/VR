(function(){
  "use strict";

  // =====================================================================
  // MODE EDITOR — saklar utama fitur admin. false = matikan TOTAL (tombol
  // login pun tidak muncul, apa pun username/password-nya). Biarkan true
  // di deployment normal — siapa yang boleh login diatur oleh Cloudflare
  // Worker (lihat PANDUAN-ADMIN.txt), bukan oleh nilai ini.
  // =====================================================================
  var MODE_EDITOR = true;

  // Alamat Cloudflare Worker Anda (setelah dideploy — lihat PANDUAN-ADMIN.txt).
  // Wajib https://... tanpa garis miring di akhir.
  var ADMIN_API_BASE = 'https://vr.area55studio-portofolio.workers.dev';

  // =====================================================================
  // DAFTAR SPOT proyek yang sedang dibuka — otomatis diisi dari
  // manifest.json (file terpisah, satu folder dengan index.html). Admin
  // yang login dan menekan "Simpan ke GitHub" menimpa manifest.json itu
  // secara otomatis — TIDAK perlu mengedit script.js ini lagi.
  // =====================================================================
  var SCENE_MANIFEST = [];

  var canvas = document.getElementById('gl');
  var gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
  if(!gl){
    document.getElementById('hint').innerHTML = 'Browser Anda tidak mendukung WebGL.';
    return;
  }

  // ---------- Shaders ----------
  var vsSource = [
    "attribute vec3 aPosition;",
    "attribute vec2 aUV;",
    "uniform mat4 uMVP;",
    "varying vec2 vUV;",
    "void main(){",
    "  vUV = aUV;",
    "  gl_Position = uMVP * vec4(aPosition, 1.0);",
    "}"
  ].join("\n");

  var fsSource = [
    "precision mediump float;",
    "varying vec2 vUV;",
    "uniform sampler2D uTex;",
    "uniform sampler2D uTexB;",
    "uniform float uBlend;",
    "void main(){",
    "  vec4 a = texture2D(uTex, vUV);",
    "  vec4 b = texture2D(uTexB, vUV);",
    "  gl_FragColor = mix(a, b, uBlend);",
    "}"
  ].join("\n");

  function compileShader(type, src){
    var s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if(!gl.getShaderParameter(s, gl.COMPILE_STATUS)){
      console.error(gl.getShaderInfoLog(s));
    }
    return s;
  }

  var vs = compileShader(gl.VERTEX_SHADER, vsSource);
  var fs = compileShader(gl.FRAGMENT_SHADER, fsSource);
  var program = gl.createProgram();
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program, gl.LINK_STATUS)){
    console.error(gl.getProgramInfoLog(program));
  }
  gl.useProgram(program);

  var aPosition = gl.getAttribLocation(program, 'aPosition');
  var aUV = gl.getAttribLocation(program, 'aUV');
  var uMVP = gl.getUniformLocation(program, 'uMVP');
  var uTex = gl.getUniformLocation(program, 'uTex');
  var uTexB = gl.getUniformLocation(program, 'uTexB');
  var uBlend = gl.getUniformLocation(program, 'uBlend');

  // ---------- Overlay shader (transparent material layers drawn on top of the base photo) ----------
  var overlayFsSource = [
    "precision mediump float;",
    "varying vec2 vUV;",
    "uniform sampler2D uOverlayTex;",
    "uniform float uOpacity;",
    "void main(){",
    "  vec4 c = texture2D(uOverlayTex, vUV);",
    "  gl_FragColor = vec4(c.rgb, c.a * uOpacity);",
    "}"
  ].join("\n");
  var overlayFs = compileShader(gl.FRAGMENT_SHADER, overlayFsSource);
  var overlayProgram = gl.createProgram();
  gl.attachShader(overlayProgram, vs); // reuse the same vertex shader
  gl.attachShader(overlayProgram, overlayFs);
  gl.linkProgram(overlayProgram);
  if(!gl.getProgramParameter(overlayProgram, gl.LINK_STATUS)){
    console.error(gl.getProgramInfoLog(overlayProgram));
  }
  var oPosition = gl.getAttribLocation(overlayProgram, 'aPosition');
  var oUV = gl.getAttribLocation(overlayProgram, 'aUV');
  var oMVP = gl.getUniformLocation(overlayProgram, 'uMVP');
  var oTex = gl.getUniformLocation(overlayProgram, 'uOverlayTex');
  var oOpacity = gl.getUniformLocation(overlayProgram, 'uOpacity');

  gl.useProgram(program);

  // ---------- Sphere geometry (viewed from inside) ----------
  var latSeg = 40, lonSeg = 60, radius = 10;
  var positions = [], uvs = [], indices = [];

  for(var i = 0; i <= latSeg; i++){
    var theta = (i / latSeg) * Math.PI; // 0..PI
    var sinT = Math.sin(theta), cosT = Math.cos(theta);
    for(var j = 0; j <= lonSeg; j++){
      var phi = (j / lonSeg) * Math.PI * 2; // 0..2PI
      var sinP = Math.sin(phi), cosP = Math.cos(phi);
      var x = radius * sinT * cosP; // tanpa tanda minus: bola dilihat dari DALAM, supaya gambar tidak terpantul kiri-kanan
      var y = radius * cosT;
      var z = radius * sinT * sinP;
      positions.push(x, y, z);
      uvs.push(j / lonSeg, i / latSeg);
    }
  }
  for(var i2 = 0; i2 < latSeg; i2++){
    for(var j2 = 0; j2 < lonSeg; j2++){
      var a = i2 * (lonSeg + 1) + j2;
      var b = a + lonSeg + 1;
      indices.push(a, b, a + 1);
      indices.push(b, b + 1, a + 1);
    }
  }

  var posBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(positions), gl.STATIC_DRAW);

  var uvBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(uvs), gl.STATIC_DRAW);

  var idxBuf = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW);

  gl.disable(gl.CULL_FACE);
  gl.disable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

  // ---------- Guard against exceeding this device's GPU texture limit ----------
  var MAX_TEX_SIZE = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096;
  function fitImageToDeviceLimit(img){
    var w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
    if(w <= MAX_TEX_SIZE && h <= MAX_TEX_SIZE) return img;
    var scale = MAX_TEX_SIZE / Math.max(w, h);
    var c = document.createElement('canvas');
    c.width = Math.round(w * scale);
    c.height = Math.round(h * scale);
    var ctx = c.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return c;
  }

  // ---------- Matrix helpers (no external math library) ----------
  function mat4Identity(){ return [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]; }

  function mat4Multiply(a, b){
    var out = new Array(16);
    for(var r = 0; r < 4; r++){
      for(var c = 0; c < 4; c++){
        var sum = 0;
        for(var k = 0; k < 4; k++){ sum += a[k*4 + r] * b[c*4 + k]; }
        out[c*4 + r] = sum;
      }
    }
    return out;
  }

  function mat4RotateX(rad){
    var c = Math.cos(rad), s = Math.sin(rad);
    return [1,0,0,0, 0,c,s,0, 0,-s,c,0, 0,0,0,1];
  }
  function mat4RotateY(rad){
    var c = Math.cos(rad), s = Math.sin(rad);
    return [c,0,-s,0, 0,1,0,0, s,0,c,0, 0,0,0,1];
  }
  function mat4Perspective(fovyRad, aspect, near, far){
    var f = 1.0 / Math.tan(fovyRad / 2);
    var nf = 1 / (near - far);
    return [
      f/aspect,0,0,0,
      0,f,0,0,
      0,0,(far+near)*nf,-1,
      0,0,(2*far*near)*nf,0
    ];
  }
  function mat4Transpose(m){
    var out = new Array(16);
    for(var r = 0; r < 4; r++){ for(var c = 0; c < 4; c++){ out[r*4+c] = m[c*4+r]; } }
    return out;
  }
  // Rotate a direction vector by the 3x3 rotation part of a column-major mat4 (ignores translation)
  function mat4TransformDir(m, v){
    return {
      x: m[0]*v.x + m[4]*v.y + m[8]*v.z,
      y: m[1]*v.x + m[5]*v.y + m[9]*v.z,
      z: m[2]*v.x + m[6]*v.y + m[10]*v.z
    };
  }
  function vecNormalize(v){
    var len = Math.sqrt(v.x*v.x + v.y*v.y + v.z*v.z) || 1;
    return { x: v.x/len, y: v.y/len, z: v.z/len };
  }
  // Fixed point on the panorama sphere from lat/lon degrees (lat: -90..90, lon: 0..360)
  function sphereFromLatLon(latDeg, lonDeg, r){
    var theta = (90 - latDeg) * Math.PI / 180;
    var phi = lonDeg * Math.PI / 180;
    return {
      x: r * Math.sin(theta) * Math.cos(phi),
      y: r * Math.cos(theta),
      z: r * Math.sin(theta) * Math.sin(phi)
    };
  }
  // Inverse: unit world direction -> lat/lon degrees on the sphere
  function latLonFromDir(dir){
    var d = vecNormalize(dir);
    var theta = Math.acos(Math.max(-1, Math.min(1, d.y)));
    var phi = Math.atan2(d.z, d.x);
    if(phi < 0) phi += Math.PI * 2;
    return { lat: 90 - theta * 180/Math.PI, lon: phi * 180/Math.PI };
  }

  // ---------- Default placeholder texture ----------
  function buildPlaceholderTexture(){
    var c = document.createElement('canvas');
    c.width = 2048; c.height = 1024;
    var ctx = c.getContext('2d');
    var grad = ctx.createLinearGradient(0,0,0,c.height);
    grad.addColorStop(0, '#2b2620');
    grad.addColorStop(0.5, '#14120f');
    grad.addColorStop(1, '#1d1a15');
    ctx.fillStyle = grad;
    ctx.fillRect(0,0,c.width,c.height);

    ctx.strokeStyle = 'rgba(201,136,79,0.35)';
    ctx.lineWidth = 2;
    for(var lon = 0; lon <= 360; lon += 30){
      var x = (lon/360) * c.width;
      ctx.beginPath(); ctx.moveTo(x,0); ctx.lineTo(x,c.height); ctx.stroke();
    }
    for(var lat = -60; lat <= 60; lat += 30){
      var y = c.height/2 - (lat/90) * (c.height/2);
      ctx.beginPath(); ctx.moveTo(0,y); ctx.lineTo(c.width,y); ctx.stroke();
    }

    ctx.fillStyle = '#c9884f';
    ctx.font = '600 46px ' + getComputedStyle(document.body).fontFamily;
    ctx.textAlign = 'center';
    var dirs = [['N',0],['E',90],['S',180],['W',270]];
    dirs.forEach(function(d){
      var x = (d[1]/360) * c.width;
      ctx.fillText(d[0], x, c.height/2 - 20);
    });

    ctx.fillStyle = 'rgba(236,231,221,0.5)';
    ctx.font = '400 22px ' + getComputedStyle(document.body).fontFamily;
    ctx.fillText('Klik "Muat Panorama" untuk membuka foto equirectangular Anda', c.width/2, c.height/2 + 60);

    return c;
  }

  function setTexParams(){
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
  var texture = gl.createTexture();   // currently displayed
  var textureB = gl.createTexture();  // incoming, only used during a transition
  function uploadTexture(source){
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    setTexParams();
  }
  function uploadTextureB(source){
    gl.bindTexture(gl.TEXTURE_2D, textureB);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    setTexParams();
  }
  // Re-upload the current video frame as texture data (called every render frame while a video scene is active)
  function refreshVideoTexture(){
    if(!activeVideoEl || activeVideoEl.readyState < 2) return;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, activeVideoEl);
  }
  uploadTexture(buildPlaceholderTexture());
  uploadTextureB(buildPlaceholderTexture());

  // ---------- Smooth crossfade transition ----------
  var TRANSITION_MS = 380;
  var transition = null; // { start, onComplete }
  function nowMs(){ return (window.performance && performance.now) ? performance.now() : Date.now(); }
  function startCrossfade(source, onComplete){
    uploadTextureB(source);
    transition = { start: nowMs(), onComplete: onComplete };
  }
  // Advances the transition and returns the current blend factor (0..1) to use this frame.
  function tickTransition(){
    if(!transition) return 0;
    var t = Math.min(1, (nowMs() - transition.start) / TRANSITION_MS);
    var eased = t * t * (3 - 2 * t); // smoothstep
    if(t >= 1){
      var tmp = texture; texture = textureB; textureB = tmp;
      var cb = transition.onComplete;
      transition = null;
      if(cb) cb();
      return 0;
    }
    return eased;
  }

  // ---------- Material zone overlays (transparent layers on top of the base photo) ----------
  // Each zone that's showing a non-default material gets its own small GL
  // texture + a fading opacity, drawn on top of the base sphere every frame.
  var zoneLayerState = {}; // "sceneIdx_zoneId" -> { glTex, opacity, target, start, duration }
  var ZONE_FADE_MS = 260;

  // Kunci memakai id unik per-spot (bukan nomor urut) supaya tetap benar
  // walaupun urutan daftar spot berubah saat foto selesai diunduh.
  var sceneUidCounter = 0;
  function zoneStateKey(scene, zoneId){
    if(!scene._uid) scene._uid = ++sceneUidCounter;
    return scene._uid + '_' + zoneId;
  }

  function setZoneOverlay(scene, zoneId, source, fadeIn){
    var key = zoneStateKey(scene, zoneId);
    var st = zoneLayerState[key];
    if(!st){
      st = { glTex: gl.createTexture(), opacity: 0, fromOpacity: 0, target: 0, start: nowMs(), duration: ZONE_FADE_MS };
      zoneLayerState[key] = st;
    }
    if(source){
      gl.bindTexture(gl.TEXTURE_2D, st.glTex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      setTexParams();
    }
    st.fromOpacity = st.opacity;
    st.start = nowMs();
    st.target = fadeIn ? 1 : 0;
  }

  // Advances one zone layer's fade and returns its current opacity (0..1) for this frame.
  function tickZoneOpacity(st){
    var t = Math.min(1, (nowMs() - st.start) / st.duration);
    var eased = t * t * (3 - 2 * t);
    st.opacity = st.fromOpacity + (st.target - st.fromOpacity) * eased;
    return st.opacity;
  }

  // ---------- State ----------
  var yaw = 0, pitch = 0, fov = 90;
  var dragging = false, lastX = 0, lastY = 0;
  var downX = 0, downY = 0, downTime = 0;
  var autoRotate = false;
  var editMode = false;
  var currentViewMatrix = mat4Identity();
  var hintEl = document.getElementById('hint');
  var hasCustomImage = false;
  var activeVideoEl = null;

  function resize(){
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var w = canvas.clientWidth, h = canvas.clientHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    gl.viewport(0,0,canvas.width, canvas.height);
  }
  window.addEventListener('resize', resize);
  resize();

  // ---------- Interaction ----------
  canvas.addEventListener('pointerdown', function(e){
    dragging = true;
    lastX = e.clientX; lastY = e.clientY;
    downX = e.clientX; downY = e.clientY;
    downTime = Date.now();
    yawT = yaw; pitchT = pitch;                // "menangkap" gambar: berhenti meluncur di posisi sekarang
    velYaw = 0; velPitch = 0; accYaw = 0; accPitch = 0;
    lastSampleT = lastMoveT = evTime(e);
    viewAnimating = true;
    canvas.classList.add('dragging');
    canvas.setPointerCapture(e.pointerId);
    hintEl.classList.add('hidden');
  });
  canvas.addEventListener('pointermove', function(e){
    if(!dragging) return;
    var dx = e.clientX - lastX;
    var dy = e.clientY - lastY;
    lastX = e.clientX; lastY = e.clientY;
    if(gyroEnabled) return; // gyroscope sudah mengendalikan arah pandang
    var sensitivity = 0.0035 * (fov / 90);
    var dYaw = dx * sensitivity * 60, dPitch = -dy * sensitivity * 60;
    yawT = normDeg360(yawT + dYaw);
    pitchT = Math.max(-89, Math.min(89, pitchT + dPitch));
    viewAnimating = true;
    // Kecepatan (derajat/ms) dihitung dari gerakan terakhir, dihaluskan.
    var t = evTime(e);
    accYaw += dYaw; accPitch += dPitch;
    var dtm = t - lastSampleT;
    if(dtm >= 4){
      if(dtm > 100){ velYaw = 0; velPitch = 0; }
      else {
        velYaw = velYaw * 0.5 + (accYaw / dtm) * 0.5;
        velPitch = velPitch * 0.5 + (accPitch / dtm) * 0.5;
      }
      accYaw = 0; accPitch = 0; lastSampleT = t;
    }
    lastMoveT = t;
  });
  function endDrag(e){
    dragging = false;
    canvas.classList.remove('dragging');
    if(e){
      var tapMoved = Math.hypot(e.clientX - downX, e.clientY - downY);
      var idleMs = evTime(e) - lastMoveT;
      // Ketukan, atau berhenti dulu sebelum dilepas, atau pengguna minta gerak dikurangi: tidak meluncur.
      if(tapMoved < 6 || idleMs > 90 || reducedMotion()){ velYaw = 0; velPitch = 0; }
      else { velYaw = clampV(velYaw); velPitch = clampV(velPitch); }
    }
    if(e && (editMode || zoneEditMode)){
      var moved = Math.hypot(e.clientX - downX, e.clientY - downY);
      if(moved < 6 && (Date.now() - downTime) < 600){
        if(zoneEditMode){
          handleZoneEditClick(e.clientX, e.clientY);
        } else {
          handleEditClick(e.clientX, e.clientY);
        }
      }
    }
  }
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', function(){ dragging = false; velYaw = 0; velPitch = 0; canvas.classList.remove('dragging'); });
  canvas.addEventListener('pointerleave', function(){ if(dragging){ dragging = false; velYaw = 0; velPitch = 0; canvas.classList.remove('dragging'); } });

  // ---------- Gerak halus & inersia saat memutar ----------
  // Saat digeser, gambar mengikuti kursor dengan sedikit "licin"; saat dilepas
  // ia terus meluncur lalu melambat pelan-pelan (seperti memutar bola dunia).
  // Rasanya bisa diatur lewat empat angka ini:
  var INERTIA_TAU = 300;  // ms: makin besar = meluncur makin lama sebelum berhenti
  var SMOOTH_TAU = 55;    // ms: makin besar = gambar makin "licin" / tertinggal dari kursor (0 = kaku)
  var V_MAX = 0.7;        // derajat/ms: batas kecepatan lemparan
  var V_MIN = 0.004;      // derajat/ms: di bawah ini dianggap berhenti
  var yawT = 0, pitchT = 0;               // arah yang dituju
  var velYaw = 0, velPitch = 0;           // kecepatan luncur (derajat/ms)
  var accYaw = 0, accPitch = 0, lastSampleT = 0, lastMoveT = 0;
  var lastViewT = null, viewAnimating = false;

  function reducedMotion(){
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }
  function clampV(v){ return Math.max(-V_MAX, Math.min(V_MAX, v)); }
  // Waktu kejadian pointer; jatuh ke jam internal kalau browser tidak memberi cap waktu yang masuk akal.
  function evTime(e){
    var now = nowMs();
    return (e && typeof e.timeStamp === 'number' && Math.abs(e.timeStamp - now) < 5000) ? e.timeStamp : now;
  }

  // Dipanggil tiap frame. Tidak bergantung pada kecepatan layar (memakai selang waktu nyata).
  function stepViewMotion(now){
    if(now === undefined) now = nowMs();
    var dt = (lastViewT === null) ? 16 : Math.min(50, Math.max(0, now - lastViewT));
    lastViewT = now;
    if(gyroEnabled){ velYaw = 0; velPitch = 0; viewAnimating = false; return; } // gyro yang mengemudi

    var coasting = !dragging && (Math.abs(velYaw) > V_MIN || Math.abs(velPitch) > V_MIN);
    if(coasting){
      yawT = normDeg360(yawT + velYaw * dt);
      pitchT = Math.max(-89, Math.min(89, pitchT + velPitch * dt));
      if(pitchT >= 89 || pitchT <= -89) velPitch = 0;
      var decay = Math.exp(-dt / INERTIA_TAU);
      velYaw *= decay; velPitch *= decay;
      if(Math.abs(velYaw) <= V_MIN && Math.abs(velPitch) <= V_MIN){ velYaw = 0; velPitch = 0; }
    } else if(!dragging){
      velYaw = 0; velPitch = 0;
    }

    var dY = normalizeDeg180(yawT - yaw), dP = pitchT - pitch;
    var settling = viewAnimating && (Math.abs(dY) > 0.02 || Math.abs(dP) > 0.02);
    if(!(dragging || coasting || settling)){
      // Diam: tidak ada yang perlu dikejar. Samakan target dengan posisi sekarang supaya
      // auto-putar, gyro, dsb. (yang mengubah yaw langsung) tidak dilawan.
      viewAnimating = false;
      yawT = yaw; pitchT = pitch;
      return;
    }
    viewAnimating = true;
    var k = (reducedMotion() || SMOOTH_TAU <= 0) ? 1 : 1 - Math.exp(-dt / SMOOTH_TAU);
    yaw = normDeg360(yaw + dY * k);
    pitch = pitch + dP * k;
  }

  canvas.addEventListener('wheel', function(e){
    e.preventDefault();
    fov += e.deltaY * 0.04;
    fov = Math.max(30, Math.min(100, fov));
    updateFovReadout();
  }, { passive: false });

  function updateFovReadout(){
    document.getElementById('fov-readout').textContent = 'FOV ' + Math.round(fov) + '°';
  }

  // ---------- Studio brand (was: compass ticks) ----------
  var playFallbackBtn = document.getElementById('playFallbackBtn');
  playFallbackBtn.addEventListener('click', function(){
    if(activeVideoEl){
      activeVideoEl.play().then(function(){
        playFallbackBtn.classList.remove('on');
      }).catch(function(){});
    }
  });

  var stageEl = document.getElementById('stage');
  var uiToggleBtn = document.getElementById('uiToggleBtn');
  var uiHidden = false;
  uiToggleBtn.addEventListener('click', function(){
    uiHidden = !uiHidden;
    stageEl.classList.toggle('ui-hidden', uiHidden);
    uiToggleBtn.textContent = uiHidden ? '👁‍🗨' : '👁';
    uiToggleBtn.title = uiHidden ? 'Tampilkan UI' : 'Sembunyikan UI';
    if(uiHidden && editMode){
      editMode = false;
      hotspotBtn.classList.remove('active');
      canvas.classList.remove('edit-mode');
      editBanner.classList.remove('on');
      rebuildHotspotMarkers();
    }
  });

  // ---------- Controls ----------
  var fileInput = document.getElementById('fileInput');
  document.getElementById('loadBtn').addEventListener('click', function(){
    fileInput.click();
  });

  // ---------- Multi-scene ("spot") management ----------
  var scenes = [];        // { name, dataURL, img }
  var activeSceneIndex = -1;
  var scenePanel = document.getElementById('scenePanel');
  var sceneFade = document.getElementById('sceneFade');

  function niceNameFromFile(filename){
    var base = filename.replace(/\.[^/.]+$/, '');
    base = base.replace(/[_-]+/g, ' ').trim();
    return base.length ? base.charAt(0).toUpperCase() + base.slice(1) : 'Spot';
  }

  // Every scene keeps material-zone state: named zones (e.g. "Lantai",
  // "Dinding") positioned on the sphere, each with independent options.
  // Non-default options are transparent overlay images faded in on top of
  // the base photo — zones don't need to know about each other.
  function initSceneMaterials(scene){
    scene.materialZones = [];
    scene.selection = {};
  }

  function renderScenePanel(){
    scenePanel.innerHTML = '';
    var admin = MODE_EDITOR && isAdminLoggedIn(); // ubah/hapus ruangan: khusus admin
    scenes.forEach(function(scene, i){
      var item = document.createElement('div');
      item.className = 'scene-item' + (i === activeSceneIndex ? ' active' : '');

      var thumb = document.createElement('div');
      thumb.className = 'thumb';
      thumb.style.backgroundImage = 'url(' + scene.thumbSrc + ')';
      if(scene.type === 'video'){
        var vbadge = document.createElement('div');
        vbadge.className = 'vbadge';
        vbadge.textContent = '▶ VIDEO';
        thumb.appendChild(vbadge);
      }

      var idx = document.createElement('div');
      idx.className = 'idx';
      idx.textContent = String(i + 1).padStart(2,'0');

      var remove = document.createElement('div');
      remove.className = 'remove';
      remove.textContent = '✕';
      remove.title = 'Hapus ruangan';
      remove.addEventListener('click', function(ev){
        ev.stopPropagation();
        removeScene(i);
      });

      var rename = document.createElement('div');
      rename.className = 'rename';
      rename.textContent = '✎';
      rename.title = 'Ganti nama ruangan';
      rename.addEventListener('click', function(ev){
        ev.stopPropagation();
        openSpotModal(scene);
      });

      var label = document.createElement('div');
      label.className = 'label';
      label.textContent = scene.name;
      if(admin){
        label.title = 'Klik dua kali (atau tombol ✎) untuk ganti nama';
        label.addEventListener('dblclick', function(ev){
          ev.stopPropagation();
          openSpotModal(scene);
        });
      }

      thumb.appendChild(idx);
      if(admin){
        thumb.appendChild(rename);
        thumb.appendChild(remove);
      }
      item.appendChild(thumb);
      item.appendChild(label);
      item.addEventListener('click', function(){
        switchScene(i);
        if(isMobileLayout()) setPanelCollapsed(true, false);   // di HP: pilih ruangan lalu panel menutup
      });

      scenePanel.appendChild(item);
    });
    if(typeof refreshPlan === 'function') refreshPlan();
    if(typeof refreshMoodBar === 'function') refreshMoodBar();
    if(typeof updatePanelToggle === 'function') updatePanelToggle();
  }

  function removeScene(i){
    var wasActive = (i === activeSceneIndex);
    var removed = scenes[i];
    if(transition) transition = null;
    if(removed && removed.type === 'video' && removed.videoEl){
      removed.videoEl.pause();
      if(removed.objectUrl) URL.revokeObjectURL(removed.objectUrl);
      if(activeVideoEl === removed.videoEl) activeVideoEl = null;
    }
    if(removed && removed.materialZones){
      removed.materialZones.forEach(function(zone){
        zone.options.forEach(function(opt){
          if(opt.objectUrl) URL.revokeObjectURL(opt.objectUrl);
        });
        var key = zoneStateKey(removed, zone.id);
        if(zoneLayerState[key]){
          gl.deleteTexture(zoneLayerState[key].glTex);
          delete zoneLayerState[key];
        }
      });
    }
    scenes.splice(i, 1);
    if(scenes.length === 0){
      activeSceneIndex = -1;
      uploadTexture(buildPlaceholderTexture());
      hintEl.classList.remove('hidden');
      hotspotLayer.innerHTML = '';
      materialZoneLayer.innerHTML = '';
    } else if(wasActive){
      activeSceneIndex = -1;
      switchScene(Math.max(0, i - 1));
      return;
    } else if(i < activeSceneIndex){
      activeSceneIndex -= 1;
    }
    renderScenePanel();
  }

  function labelToColor(str){
    var hash = 0;
    for(var i = 0; i < str.length; i++){ hash = str.charCodeAt(i) + ((hash << 5) - hash); }
    var hue = Math.abs(hash) % 360;
    return 'hsl(' + hue + ', 42%, 27%)';
  }

  function slugify(name){
    return name.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'x';
  }

  // ---------- Material zones (in-image, layered overlays) ----------
  // Each zone has independent options. The scene's base photo already shows
  // the FIRST ("Default") option for every zone. Non-default options are
  // small transparent PNG overlays (just that wall/floor's pixels) that get
  // faded in on top of the base photo — zones are fully independent since
  // no combination photos are needed.
  var materialZoneLayer = document.getElementById('materialZoneLayer');
  var zonePopup = document.getElementById('zonePopup');
  var zonePopupHeader = document.getElementById('zonePopupHeader');
  var zonePopupSwatches = document.getElementById('zonePopupSwatches');
  var zoneEditBanner = document.getElementById('zoneEditBanner');
  var zoneBtn = document.getElementById('zoneBtn');
  var zoneEditMode = false;
  var lastZonePopupX = 0, lastZonePopupY = 0;

  function closeZonePopup(){
    zonePopup.classList.remove('on');
  }

  document.addEventListener('pointerdown', function(e){
    if(zonePopup.classList.contains('on') && !zonePopup.contains(e.target) && !materialZoneLayer.contains(e.target)){
      closeZonePopup();
    }
  });

  zoneBtn.addEventListener('click', function(){
    zoneEditMode = !zoneEditMode;
    if(zoneEditMode && editMode){
      editMode = false;
      hotspotBtn.classList.remove('active');
      canvas.classList.remove('edit-mode');
      editBanner.classList.remove('on');
    }
    zoneBtn.classList.toggle('active', zoneEditMode);
    canvas.classList.toggle('edit-mode', zoneEditMode || editMode);
    zoneEditBanner.classList.toggle('on', zoneEditMode);
    closeZonePopup();
  });

  function handleZoneEditClick(clientX, clientY){
    if(activeSceneIndex === -1) return;
    var scene = scenes[activeSceneIndex];
    var rect = canvas.getBoundingClientRect();
    var ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    var ndcY = -(((clientY - rect.top) / rect.height) * 2 - 1);
    var tanHalfFovY = Math.tan((fov * Math.PI/180) / 2);
    var aspect = rect.width / rect.height;
    var dirView = vecNormalize({ x: ndcX * tanHalfFovY * aspect, y: ndcY * tanHalfFovY, z: -1 });
    var invRot = mat4Transpose(currentViewMatrix);
    var dirWorld = mat4TransformDir(invRot, dirView);
    var ll = latLonFromDir(dirWorld);

    var label = prompt('Nama zona material baru (misal: Lantai):');
    if(!label || !label.trim()) return;
    label = label.trim();

    var zoneId = 'z' + (scene.materialZones.length + 1) + '_' + slugify(label);
    var options = [{ key: 'default', label: 'Default' }];
    scene.materialZones.push({ id: zoneId, label: label, lat: ll.lat, lon: ll.lon, options: options });
    scene.selection[zoneId] = 'default';

    rebuildZoneMarkers();
    alert('Zona "' + label + '" dibuat dengan opsi "Default" (tampilan foto asli). Klik titik ini lagi (mode edit) untuk menambah pilihan material lain.');
  }

  function rebuildZoneMarkers(){
    materialZoneLayer.innerHTML = '';
    closeZonePopup();
    if(activeSceneIndex === -1) return;
    var scene = scenes[activeSceneIndex];
    (scene.materialZones || []).forEach(function(zone, zi){
      var el = document.createElement('div');
      el.className = 'zone-marker';
      el.innerHTML = '<div class="zone-ring"></div><div class="zone-core"></div><div class="zone-tag"></div>';
      el.querySelector('.zone-tag').textContent = zone.label;
      el.addEventListener('click', function(ev){
        ev.stopPropagation();
        var r = el.getBoundingClientRect();
        openZonePopup(zi, r.left + r.width/2, r.top);
      });
      el._zone = zone;
      materialZoneLayer.appendChild(el);
    });
  }

  function updateZonePositions(mvp, rectW, rectH){
    var children = materialZoneLayer.children;
    for(var i = 0; i < children.length; i++){
      var el = children[i];
      var z = el._zone;
      var p = sphereFromLatLon(z.lat, z.lon, radius);
      var cw = mvp[3]*p.x + mvp[7]*p.y + mvp[11]*p.z + mvp[15];
      if(cw <= 0.05){ el.style.display = 'none'; continue; }
      var cx = mvp[0]*p.x + mvp[4]*p.y + mvp[8]*p.z + mvp[12];
      var cy = mvp[1]*p.x + mvp[5]*p.y + mvp[9]*p.z + mvp[13];
      var ndx = cx / cw, ndy = cy / cw;
      if(ndx < -1.15 || ndx > 1.15 || ndy < -1.15 || ndy > 1.15){ el.style.display = 'none'; continue; }
      el.style.display = 'block';
      el.style.left = ((ndx * 0.5 + 0.5) * rectW) + 'px';
      el.style.top = ((1 - (ndy * 0.5 + 0.5)) * rectH) + 'px';
    }
  }

  var zonePopupDelete = document.getElementById('zonePopupDelete');

  // NOTE on dialogs: window.prompt()/confirm() can silently invalidate the
  // browser's "user activation" state. If a file input's .click() is called
  // AFTER one of those dialogs has already appeared, some browsers block the
  // picker from opening with no visible error. To avoid that, the "+" add
  // tile below calls zoneFileInput.click() DIRECTLY from the click event —
  // no prompt() runs beforehand — and we only ask for the option's label
  // AFTER a file has already been chosen (safe, since nothing needs to open
  // a picker after that point).
  function openZonePopup(zoneIndex, screenX, screenY){
    lastZonePopupX = screenX; lastZonePopupY = screenY;
    var scene = scenes[activeSceneIndex];
    var zone = scene.materialZones[zoneIndex];
    zonePopupHeader.textContent = zone.label + (zoneEditMode ? ' (edit)' : '');
    zonePopupSwatches.innerHTML = '';

    zone.options.forEach(function(opt, oi){
      var sw = document.createElement('div');
      sw.className = 'swatch' + (scene.selection[zone.id] === opt.key ? ' active' : '');
      var icon = document.createElement('div');
      icon.className = 'swatch-icon';
      icon.style.background = labelToColor(opt.label);
      icon.textContent = opt.label.charAt(0).toUpperCase();
      var label = document.createElement('div');
      label.className = 'swatch-label';
      label.textContent = opt.label;
      sw.appendChild(icon);
      sw.appendChild(label);

      if(zoneEditMode && oi > 0){
        var rm = document.createElement('div');
        rm.className = 'swatch-remove';
        rm.textContent = '✕';
        rm.title = 'Hapus pilihan ini';
        rm.addEventListener('click', function(ev){
          ev.stopPropagation();
          if(confirm('Hapus pilihan "' + opt.label + '"?')){
            if(scene.selection[zone.id] === opt.key){
              setZoneOverlay(scene, zone.id, null, false);
              scene.selection[zone.id] = zone.options[0].key;
            }
            zone.options.splice(oi, 1);
            openZonePopup(zoneIndex, screenX, screenY);
          }
        });
        sw.appendChild(rm);
      }

      var moodSel = wantedMood();
      var unavailable = !!(moodSel && !isMainMood(moodSel) && oi > 0 && !optHasMood(opt, moodSel));
      if(unavailable){ sw.className += ' disabled'; sw.title = 'Belum ada untuk mood "' + moodLabel(moodSel) + '"'; }
      sw.addEventListener('click', function(){
        if(unavailable) return;
        applyZoneSelection(zoneIndex, opt.key);
        if(!zoneEditMode) closeZonePopup();
      });
      zonePopupSwatches.appendChild(sw);
    });

    if(zoneEditMode){
      var addTile = document.createElement('div');
      addTile.className = 'swatch add-swatch';
      addTile.textContent = '+';
      addTile.title = 'Tambah pilihan material baru';
      addTile.addEventListener('click', function(){
        // Direct click → click(): no prompt() in between, so the picker opens reliably.
        pendingZoneOptionUpload = { scene: scene, zoneIndex: zoneIndex };
        zoneFileInput.click();
      });
      zonePopupSwatches.appendChild(addTile);

      zonePopupDelete.style.display = 'block';
      zonePopupDelete.onclick = function(){
        if(confirm('Hapus zona "' + zone.label + '"? Semua pilihan materialnya ikut terhapus.')){
          setZoneOverlay(scene, zone.id, null, false);
          scene.materialZones.splice(zoneIndex, 1);
          delete scene.selection[zone.id];
          rebuildZoneMarkers();
        }
      };
    } else {
      zonePopupDelete.style.display = 'none';
    }

    zonePopup.classList.add('on');
    var pw = zonePopup.offsetWidth || 220, ph = zonePopup.offsetHeight || 100;
    var x = Math.min(Math.max(8, screenX - pw/2), window.innerWidth - pw - 8);
    var y = Math.max(8, screenY - ph - 14);
    zonePopup.style.left = x + 'px';
    zonePopup.style.top = y + 'px';
  }

  // ---------- Uploading an overlay image for one zone option ----------
  var zoneFileInput = document.getElementById('zoneFileInput');
  var pendingZoneOptionUpload = null;

  zoneFileInput.addEventListener('change', function(e){
    var file = e.target.files && e.target.files[0];
    zoneFileInput.value = '';
    if(!file || !pendingZoneOptionUpload) return;
    var pending = pendingZoneOptionUpload;
    pendingZoneOptionUpload = null;
    var scene = pending.scene;
    if(scenes.indexOf(scene) === -1) return;
    var zone = scene.materialZones[pending.zoneIndex];

    // Safe to prompt now — the file is already picked, nothing after this
    // needs to open another native dialog before a file input.
    var label = prompt('Nama pilihan material ini (misal: Kayu):', niceNameFromFile(file.name));
    if(!label || !label.trim()){
      openZonePopup(pending.zoneIndex, lastZonePopupX, lastZonePopupY);
      return;
    }
    label = label.trim();
    var key = slugify(label);
    var n = 1;
    while(zone.options.some(function(o){ return o.key === key; })){
      key = slugify(label) + '-' + (++n);
    }

    function finalize(media){
      zone.options.push({ key: key, label: label, type: media.type, img: media.img, videoEl: media.videoEl, thumbSrc: media.thumbSrc, sourceFile: file });
      rebuildZoneMarkers();
      var r = materialZoneLayer.children[pending.zoneIndex] && materialZoneLayer.children[pending.zoneIndex].getBoundingClientRect();
      if(r) openZonePopup(pending.zoneIndex, r.left + r.width/2, r.top);
    }

    if(file.type.indexOf('video/') === 0){
      var objectUrl = URL.createObjectURL(file);
      var video = document.createElement('video');
      video.src = objectUrl;
      video.muted = true; video.loop = true; video.playsInline = true;
      video.setAttribute('playsinline', '');
      video.addEventListener('loadeddata', function onReady(){
        video.removeEventListener('loadeddata', onReady);
        finalize({ type: 'video', img: null, videoEl: video, thumbSrc: capturePosterFrame(video) });
      });
    } else {
      var reader = new FileReader();
      reader.onload = function(ev){
        var img = new Image();
        img.onload = function(){
          finalize({ type: 'image', img: fitImageToDeviceLimit(img), videoEl: null, thumbSrc: ev.target.result });
        };
        img.src = ev.target.result;
      };
      reader.readAsDataURL(file);
    }
  });


  function addFilesAsScenes(fileList){
    var files = Array.prototype.slice.call(fileList);
    files.forEach(function(file){
      if(file.type.indexOf('video/') === 0){
        addVideoFileAsScene(file);
        return;
      }
      var reader = new FileReader();
      reader.onload = function(ev){
        var img = new Image();
        img.onload = function(){
          scenes.push({ name: niceNameFromFile(file.name), thumbSrc: ev.target.result, img: fitImageToDeviceLimit(img), type: 'image', hotspots: [], sourceFile: file });
          initSceneMaterials(scenes[scenes.length - 1]);
          hintEl.classList.add('hidden');
          if(activeSceneIndex === -1){
            switchScene(scenes.length - 1);
          } else {
            renderScenePanel();
          }
        };
        img.src = ev.target.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function addVideoFileAsScene(file){
    var objectUrl = URL.createObjectURL(file);
    var video = document.createElement('video');
    video.src = objectUrl;
    video.muted = true;
    video.loop = true;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.crossOrigin = 'anonymous';
    video.addEventListener('loadeddata', function onReady(){
      video.removeEventListener('loadeddata', onReady);
      var poster = capturePosterFrame(video);
      scenes.push({ name: niceNameFromFile(file.name), thumbSrc: poster, img: null, videoEl: video, objectUrl: objectUrl, type: 'video', hotspots: [], sourceFile: file });
      initSceneMaterials(scenes[scenes.length - 1]);
      hintEl.classList.add('hidden');
      if(activeSceneIndex === -1){
        switchScene(scenes.length - 1);
      } else {
        renderScenePanel();
      }
    });
  }

  function capturePosterFrame(videoEl){
    try{
      var c = document.createElement('canvas');
      c.width = 512; c.height = 256;
      var ctx = c.getContext('2d');
      ctx.drawImage(videoEl, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', 0.7);
    } catch(err){
      return '';
    }
  }

  fileInput.addEventListener('change', function(e){
    if(e.target.files && e.target.files.length){
      addFilesAsScenes(e.target.files);
    }
    fileInput.value = '';
  });

  // ---------- Hotspots ----------
  var hotspotLayer = document.getElementById('hotspotLayer');
  var editBanner = document.getElementById('editBanner');
  var hotspotBtn = document.getElementById('hotspotBtn');

  hotspotBtn.addEventListener('click', function(){
    editMode = !editMode;
    hotspotBtn.classList.toggle('active', editMode);
    canvas.classList.toggle('edit-mode', editMode);
    editBanner.classList.toggle('on', editMode);
    rebuildHotspotMarkers();
  });

  function findSceneIndexByName(name){
    var target = (name || '').trim().toLowerCase();
    for(var i = 0; i < scenes.length; i++){
      if(scenes[i].name.trim().toLowerCase() === target) return i;
    }
    return -1;
  }

  function handleEditClick(clientX, clientY){
    if(activeSceneIndex === -1) return;
    var rect = canvas.getBoundingClientRect();

    // Clicked directly on an existing marker -> handled by the marker's own
    // listener (delete), so if we're here it's empty panorama space -> add.
    var ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    var ndcY = -(((clientY - rect.top) / rect.height) * 2 - 1);
    var tanHalfFovY = Math.tan((fov * Math.PI/180) / 2);
    var aspect = rect.width / rect.height;
    var dirView = vecNormalize({ x: ndcX * tanHalfFovY * aspect, y: ndcY * tanHalfFovY, z: -1 });
    var invRot = mat4Transpose(currentViewMatrix);
    var dirWorld = mat4TransformDir(invRot, dirView);
    var ll = latLonFromDir(dirWorld);

    var others = scenes.filter(function(s, i){ return i !== activeSceneIndex; });
    if(others.length === 0){
      alert('Muat / tambahkan spot lain dulu sebelum membuat hotspot tujuan.');
      return;
    }
    var list = others.map(function(s, i){ return (i+1) + '. ' + s.name; }).join('\n');
    var answer = prompt('Hotspot ini menuju ke spot mana?\n\n' + list + '\n\nMasukkan nomor:', '1');
    if(answer === null) return;
    var idx = parseInt(answer, 10) - 1;
    if(isNaN(idx) || idx < 0 || idx >= others.length){
      alert('Nomor tidak valid, hotspot tidak dibuat.');
      return;
    }
    var targetScene = others[idx];

    if(!scenes[activeSceneIndex].hotspots) scenes[activeSceneIndex].hotspots = [];
    scenes[activeSceneIndex].hotspots.push({
      lat: ll.lat, lon: ll.lon,
      target: targetScene.name
    });
    rebuildHotspotMarkers();
  }

  function rebuildHotspotMarkers(){
    hotspotLayer.innerHTML = '';
    if(activeSceneIndex === -1) return;
    var scene = scenes[activeSceneIndex];
    var hotspots = scene.hotspots || [];
    hotspots.forEach(function(hs, hIdx){
      var el = document.createElement('div');
      el.className = 'hotspot' + (editMode ? ' edit-mode' : '');
      el.innerHTML = '<div class="ring"></div><div class="ring2"></div><div class="core"></div><div class="arrow"></div><div class="tag"></div>';
      el.querySelector('.tag').textContent = editMode ? ('Hapus · → ' + hs.target) : ('→ ' + hs.target);
      el.addEventListener('click', function(ev){
        ev.stopPropagation();
        if(editMode){
          if(confirm('Hapus hotspot menuju "' + hs.target + '"?')){
            hotspots.splice(hIdx, 1);
            rebuildHotspotMarkers();
          }
        } else {
          var targetIdx = findSceneIndexByName(hs.target);
          if(targetIdx === -1){
            alert('Spot tujuan "' + hs.target + '" belum dimuat.');
          } else {
            switchScene(targetIdx);
          }
        }
      });
      el._hs = hs;
      hotspotLayer.appendChild(el);
    });
  }

  function updateHotspotPositions(mvp, rectW, rectH){
    var children = hotspotLayer.children;
    for(var i = 0; i < children.length; i++){
      var el = children[i];
      var hs = el._hs;
      var p = sphereFromLatLon(hs.lat, hs.lon, radius);
      var cw = mvp[3]*p.x + mvp[7]*p.y + mvp[11]*p.z + mvp[15];
      if(cw <= 0.05){ el.style.display = 'none'; continue; }
      var cx = mvp[0]*p.x + mvp[4]*p.y + mvp[8]*p.z + mvp[12];
      var cy = mvp[1]*p.x + mvp[5]*p.y + mvp[9]*p.z + mvp[13];
      var ndx = cx / cw, ndy = cy / cw;
      if(ndx < -1.15 || ndx > 1.15 || ndy < -1.15 || ndy > 1.15){ el.style.display = 'none'; continue; }
      el.style.display = 'block';
      el.style.left = ((ndx * 0.5 + 0.5) * rectW) + 'px';
      el.style.top = ((1 - (ndy * 0.5 + 0.5)) * rectH) + 'px';
    }
  }

  // ---------- Export configuration ----------
  var exportModal = document.getElementById('exportModal');
  var exportText = document.getElementById('exportText');

  // Produces the same plain-object shape that manifest.json holds. Used both
  // by the manual "Ekspor Konfigurasi" viewer and by "Simpan ke GitHub".
  function buildManifestJSON(){
    return scenes.map(function(s){
      var baseExt = s.type === 'video' ? '.mp4' : '.jpg';
      var out = {
        name: s.name,
        src: s.src || ('images/' + projectPrefix() + slugify(s.name) + baseExt),
        hotspots: (s.hotspots || []).map(function(h){
          return { lat: Math.round(h.lat * 10) / 10, lon: Math.round(h.lon * 10) / 10, target: h.target };
        })
      };
      var moodIds = currentMoods().slice(1).map(function(m){ return m.id; });
      var sm_ = {};
      moodIds.forEach(function(mid){
        var e = s.moods && s.moods[mid];
        if(e) sm_[mid] = moodEntrySrc(e) || ('images/' + projectPrefix() + slugify(s.name) + '-' + slugify(mid) + '.jpg');
      });
      if(Object.keys(sm_).length) out.moods = sm_;
      if(s.materialZones && s.materialZones.length){
        out.materialZones = s.materialZones.map(function(z){
          return {
            id: z.id, label: z.label,
            lat: Math.round(z.lat * 10) / 10, lon: Math.round(z.lon * 10) / 10,
            options: z.options.map(function(o, oi){
              if(oi === 0) return { key: o.key, label: o.label };
              var ext = o.type === 'video' ? '.mp4' : '.png';
              var res = { key: o.key, label: o.label, src: o.src || ('images/' + projectPrefix() + slugify(s.name) + '-' + slugify(z.label) + '-' + slugify(o.label) + ext) };
              var om = {};
              moodIds.forEach(function(mid){
                var e = o.moods && o.moods[mid];
                if(e) om[mid] = moodEntrySrc(e) || ('images/' + projectPrefix() + slugify(s.name) + '-' + slugify(z.label) + '-' + slugify(o.label) + '-' + slugify(mid) + '.png');
              });
              if(Object.keys(om).length) res.moods = om;
              return res;
            })
          };
        });
      }
      var sp = normalizeScenePlan(s.plan);
      if(sp && currentPlans().some(function(f){ return f.id === sp.floor; })){
        out.plan = { floor: sp.floor, x: Math.round(sp.x * 10000) / 10000, y: Math.round(sp.y * 10000) / 10000 };
        if(typeof sp.heading === 'number') out.plan.heading = Math.round(sp.heading * 10) / 10;
      }
      return out;
    });
  }

  function buildExportText(){
    return JSON.stringify(buildProjectsManifest(), null, 2);
  }

  document.getElementById('exportBtn').addEventListener('click', function(){
    exportText.value = buildExportText();
    exportModal.classList.add('on');
  });
  document.getElementById('exportCloseBtn').addEventListener('click', function(){
    exportModal.classList.remove('on');
  });
  document.getElementById('exportCopyBtn').addEventListener('click', function(){
    exportText.select();
    if(navigator.clipboard && navigator.clipboard.writeText){
      navigator.clipboard.writeText(exportText.value);
    } else {
      document.execCommand('copy');
    }
  });

  // ---------- Admin login (Cloudflare Worker + GitHub) ----------
  var adminKeyBtn = document.getElementById('adminKeyBtn');
  var adminLoginModal = document.getElementById('adminLoginModal');
  var adminLoginBox = document.getElementById('adminLoginBox');
  var adminUsernameInput = document.getElementById('adminUsernameInput');
  var adminPasswordInput = document.getElementById('adminPasswordInput');
  var adminLoginError = document.getElementById('adminLoginError');
  var adminLoginCancelBtn = document.getElementById('adminLoginCancelBtn');
  var saveGithubBtn = document.getElementById('saveGithubBtn');
  var saveProgressModal = document.getElementById('saveProgressModal');
  var saveProgressText = document.getElementById('saveProgressText');
  var saveProgressCloseBtn = document.getElementById('saveProgressCloseBtn');

  var ADMIN_SESSION_KEY = 'tour360AdminSession';
  var adminSession = null;

  function loadAdminSession(){
    try{
      var raw = sessionStorage.getItem(ADMIN_SESSION_KEY);
      if(!raw) return;
      var s = JSON.parse(raw);
      if(s && s.token && s.expiresAt > Date.now()) adminSession = s;
    } catch(e){}
  }
  function persistAdminSession(){
    try{
      if(adminSession) sessionStorage.setItem(ADMIN_SESSION_KEY, JSON.stringify(adminSession));
      else sessionStorage.removeItem(ADMIN_SESSION_KEY);
    } catch(e){}
  }
  function isAdminLoggedIn(){
    return !!(adminSession && adminSession.token && adminSession.expiresAt > Date.now());
  }

  // Menampilkan/menyembunyikan semua tombol edit sekaligus, berdasarkan
  // status login — INI yang membuat pengunjung biasa hanya melihat viewer
  // bersih, dan tombol-tombol ini baru muncul setelah admin login.
  function applyAdminUI(){
    var show = MODE_EDITOR && isAdminLoggedIn();
    ['loadBtn', 'hotspotBtn', 'zoneBtn', 'exportBtn', 'saveGithubBtn', 'editMenuBtn', 'moodsBtn', 'spotMoodsBtn'].forEach(function(id){
      var el = document.getElementById(id);
      if(el) el.style.display = show ? '' : 'none';
    });
    if(adminKeyBtn){
      adminKeyBtn.style.display = MODE_EDITOR ? '' : 'none';
      adminKeyBtn.classList.toggle('logged-in', isAdminLoggedIn());
      adminKeyBtn.title = isAdminLoggedIn() ? 'Logout Admin' : 'Login Admin';
    }
    if(typeof renderProjectsPage === 'function') renderProjectsPage();
    if(currentProjectId) renderScenePanel();
  }

  if(adminKeyBtn){
    adminKeyBtn.addEventListener('click', function(){
      if(isAdminLoggedIn()){
        if(confirm(hasUnsavedChanges() ? 'Ada perubahan yang BELUM disimpan, dan tidak bisa disimpan sebelum login lagi. Tetap logout?' : 'Logout dari mode admin?')){
          adminSession = null;
          persistAdminSession();
          applyAdminUI();
        }
        return;
      }
      adminLoginError.textContent = '';
      adminUsernameInput.value = '';
      adminPasswordInput.value = '';
      adminLoginModal.classList.add('on');
      adminUsernameInput.focus();
    });
  }
  if(adminLoginCancelBtn){
    adminLoginCancelBtn.addEventListener('click', function(){
      adminLoginModal.classList.remove('on');
    });
  }
  if(adminLoginBox){
    adminLoginBox.addEventListener('submit', function(e){
      e.preventDefault();
      adminLoginError.textContent = 'Memeriksa…';
      fetch(ADMIN_API_BASE + '/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: adminUsernameInput.value, password: adminPasswordInput.value })
      }).then(function(res){
        return res.json().then(function(data){ return { ok: res.ok, data: data }; });
      }).then(function(result){
        if(!result.ok){
          adminLoginError.textContent = result.data.error || 'Login gagal.';
          return;
        }
        adminSession = { token: result.data.token, expiresAt: result.data.expiresAt };
        persistAdminSession();
        adminLoginModal.classList.remove('on');
        applyAdminUI();
      }).catch(function(){
        adminLoginError.textContent = 'Tidak bisa menghubungi server admin. Cek koneksi internet atau alamat ADMIN_API_BASE di script.js.';
      });
    });
  }

  // ---------- Upload ke GitHub lewat Cloudflare Worker ----------
  function fileToBase64(blobOrFile){
    return new Promise(function(resolve, reject){
      var reader = new FileReader();
      reader.onload = function(){
        var result = reader.result;
        var idx = result.indexOf(',');
        resolve(idx !== -1 ? result.slice(idx + 1) : result);
      };
      reader.onerror = function(){ reject(new Error('Gagal membaca file.')); };
      reader.readAsDataURL(blobOrFile);
    });
  }

  function adminFetch(path, options){
    options = options || {};
    options.headers = Object.assign({}, options.headers, { 'Authorization': 'Bearer ' + (adminSession ? adminSession.token : '') });
    return fetch(ADMIN_API_BASE + path, options).then(function(res){
      return res.json().catch(function(){ return {}; }).then(function(data){
        if(!res.ok) throw new Error(data.error || ('Server admin menolak permintaan (status ' + res.status + ').'));
        return data;
      });
    });
  }

  function githubPutFile(path, base64Content, message){
    return adminFetch('/sha?path=' + encodeURIComponent(path)).then(function(shaRes){
      var body = { message: message, content: base64Content };
      if(shaRes.sha) body.sha = shaRes.sha;
      return adminFetch('/upload?path=' + encodeURIComponent(path), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
    });
  }

  function fileExt(file, fallback){
    var m = /\.([a-zA-Z0-9]+)$/.exec((file && file.name) || '');
    return m ? m[1].toLowerCase() : fallback;
  }

  function uniquePath(baseNoExt, ext, used){
    var dirPrefix = 'images/';
    if(baseNoExt.indexOf(dirPrefix) === 0 && baseNoExt.length > dirPrefix.length + 90){
      baseNoExt = baseNoExt.slice(0, dirPrefix.length + 90); // batas panjang nama file di Worker
    }
    var candidate = baseNoExt + '.' + ext;
    var n = 1;
    while(used.has(candidate)){
      candidate = baseNoExt + '-' + (++n) + '.' + ext;
    }
    used.add(candidate);
    return candidate;
  }

  // Mengumpulkan semua foto/video yang baru ditambahkan secara lokal (lewat
  // "+ Tambah Spot" atau Zona Material) dan belum punya path GitHub (belum
  // pernah tersimpan). Hanya ini yang perlu diupload — spot/opsi yang sudah
  // datang dari manifest.json (sudah punya src) dilewati.
  function collectPendingUploads(){
    var jobs = [];
    function moodJob(holder, mid, baseName, defExt){
      var e = holder.moods && holder.moods[mid];
      if(!e || !e.sourceFile) return;
      jobs.push({
        sourceFile: e.sourceFile,
        // mengganti file yang sudah tersimpan = menimpa path yang sama
        makePath: function(used){
          if(e.src){ used.add(e.src); return e.src; }
          return uniquePath(baseName, fileExt(e.sourceFile, defExt), used);
        },
        apply: function(path){ e.src = path; e.sourceFile = null; }
      });
    }
    scenes.forEach(function(scene){
      if(!scene.src && scene.sourceFile){
        jobs.push({
          sourceFile: scene.sourceFile,
          makePath: function(used){ return uniquePath('images/' + projectPrefix() + slugify(scene.name), fileExt(scene.sourceFile, scene.type === 'video' ? 'mp4' : 'jpg'), used); },
          apply: function(path){ scene.src = path; }
        });
      }
      currentMoods().slice(1).forEach(function(m){
        moodJob(scene, m.id, 'images/' + projectPrefix() + slugify(scene.name) + '-' + slugify(m.id), 'jpg');
      });
      (scene.materialZones || []).forEach(function(zone){
        zone.options.forEach(function(opt, oi){
          if(oi > 0 && !opt.src && opt.sourceFile){
            jobs.push({
              sourceFile: opt.sourceFile,
              makePath: function(used){ return uniquePath('images/' + projectPrefix() + slugify(scene.name) + '-' + slugify(zone.label) + '-' + slugify(opt.label), fileExt(opt.sourceFile, opt.type === 'video' ? 'mp4' : 'png'), used); },
              apply: function(path){ opt.src = path; }
            });
          }
          if(oi > 0){
            currentMoods().slice(1).forEach(function(m){
              moodJob(opt, m.id, 'images/' + projectPrefix() + slugify(scene.name) + '-' + slugify(zone.label) + '-' + slugify(opt.label) + '-' + slugify(m.id), 'png');
            });
          }
        });
      });
    });
    return jobs;
  }

  // ======================================================================
  // BANYAK PROYEK — halaman awal berisi kartu-kartu proyek; tiap proyek
  // punya daftar spot sendiri. Semuanya disimpan di satu manifest.json
  // (versi 2): { version: 2, projects: [ { id, title, thumb, scenes } ] }
  // ======================================================================
  var projectsData = { projects: [] };  // data mentah dari manifest.json
  var currentProjectId = null;          // null = sedang di halaman daftar proyek
  var projectLoadToken = 0;             // membatalkan pemuatan proyek lama yang telat selesai
  var projectSnapshot = null;           // tanda tangan isi proyek terbuka setelah selesai dimuat
  var savedFiles = new Set();           // semua path file yang dirujuk manifest terakhir
  var metaDirty = false;                // judul/thumbnail/daftar proyek berubah, belum disimpan
  var saving = false;
  var THUMB_W = 640, THUMB_H = 400;

  var stageNode = document.getElementById('stage');
  var projectsPageEl = null, projectsGridEl = null, projectsEmptyEl = null, projectsAdminBarEl = null;
  var backBtnEl = null, thumbFileInput = null;
  var pm = {};            // elemen-elemen modal proyek
  var projectDraft = null;

  function mk(tag, cls, text){
    var e = document.createElement(tag);
    if(cls) e.className = cls;
    if(text !== undefined) e.textContent = text;
    return e;
  }

  function projectPrefix(){ return currentProjectId ? currentProjectId + '-' : ''; }

  function findProject(id){
    for(var i = 0; i < projectsData.projects.length; i++){
      if(projectsData.projects[i].id === id) return projectsData.projects[i];
    }
    return null;
  }

  // Menerima format lama (array spot langsung) maupun format baru (v2).
  function normalizeManifest(data){
    var list = [];
    if(Array.isArray(data)){
      if(data.length) list.push({ id: 'proyek-1', title: 'Proyek 1', scenes: data });
    } else if(data && Array.isArray(data.projects)){
      list = data.projects;
    }
    var seen = {};
    var out = [];
    list.forEach(function(p, i){
      if(!p || typeof p !== 'object') return;
      var title = (typeof p.title === 'string' && p.title.trim()) ? p.title.trim() : ('Proyek ' + (i + 1));
      var id = (typeof p.id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,60}$/.test(p.id)) ? p.id : slugify(title);
      var base = id, n = 1;
      while(seen[id]) id = base + '-' + (++n);
      seen[id] = true;
      out.push({
        id: id, title: title,
        thumb: (typeof p.thumb === 'string' && p.thumb) ? p.thumb : undefined,
        thumbV: typeof p.thumbV === 'number' ? p.thumbV : undefined,
        thumbAuto: p.thumbAuto !== false,
        thumbFrom: typeof p.thumbFrom === 'string' ? p.thumbFrom : undefined,
        moods: normalizeMoods(p.moods),
        plans: normalizePlans(p.plans),
        scenes: Array.isArray(p.scenes) ? p.scenes : []
      });
    });
    return out;
  }

  // Mengumpulkan path file dari daftar spot — bisa data mentah manifest
  // maupun objek spot yang hidup di memori (keduanya punya src & materialZones).
  function addScenePaths(set, sceneList){
    (sceneList || []).forEach(function(s){
      if(!s) return;
      if(typeof s.src === 'string' && s.src) set.add(s.src);
      Object.keys(s.moods || {}).forEach(function(k){ var v = moodEntrySrc(s.moods[k]); if(v) set.add(v); });
      (s.materialZones || []).forEach(function(z){
        ((z && z.options) || []).forEach(function(o){
          if(o && typeof o.src === 'string' && o.src) set.add(o.src);
          if(o) Object.keys(o.moods || {}).forEach(function(k){ var v = moodEntrySrc(o.moods[k]); if(v) set.add(v); });
        });
      });
    });
  }

  function collectFileRefs(projects){
    var set = new Set();
    projects.forEach(function(p){
      if(p.thumb) set.add(p.thumb);
      (p.plans || []).forEach(function(f){ if(f && f.src) set.add(f.src); });
      addScenePaths(set, p.scenes);
    });
    return set;
  }

  // Path yang SUDAH dipakai sekarang (tanpa spot/opsi yang baru ditambahkan
  // dan belum terupload) — supaya file baru tidak menimpa file yang sedang dipakai.
  function refsExcludingPending(){
    var set = new Set();
    projectsData.projects.forEach(function(p){
      if(p.thumb) set.add(p.thumb);
      (p.plans || []).forEach(function(f){ if(f && f.src) set.add(f.src); });
      if(p.id === currentProjectId) addScenePaths(set, scenes);
      else addScenePaths(set, p.scenes);
    });
    return set;
  }

  function computeOrphans(saved, refs){
    var out = [];
    saved.forEach(function(path){
      if(!refs.has(path) && /^images\//.test(path)) out.push(path);
    });
    return out;
  }

  function buildProjectsManifest(){
    return {
      version: 2,
      projects: projectsData.projects.map(function(p){
        var o = { id: p.id, title: p.title };
        if(p.thumb){ o.thumb = p.thumb; if(p.thumbV) o.thumbV = p.thumbV; }
        o.thumbAuto = p.thumbAuto !== false;
        if(p.thumbFrom) o.thumbFrom = p.thumbFrom;
        var planList = (p.plans || []).filter(function(f){ return f.src; }).map(function(f){
          var r = { id: f.id, label: f.label, src: f.src };
          if(f.v) r.v = f.v;
          return r;
        });
        if(planList.length) o.plans = planList;
        if(p.moods && p.moods.length) o.moods = p.moods.map(function(m){ return { id: m.id, label: m.label, icon: m.icon }; });
        o.scenes = (p.id === currentProjectId) ? buildManifestJSON() : p.scenes;
        return o;
      })
    };
  }

  function signature(){ return JSON.stringify(buildManifestJSON()); }

  function maybeTakeSnapshot(){
    if(projectSnapshot === null && sceneLoadedCount >= SCENE_MANIFEST.length) projectSnapshot = signature();
  }

  function hasUnsavedChanges(){
    if(!(MODE_EDITOR && isAdminLoggedIn())) return false;
    if(metaDirty) return true;
    if(currentProjectId){
      if(collectPendingUploads().length) return true;
      if(projectSnapshot !== null && signature() !== projectSnapshot) return true;
    }
    return false;
  }

  // Memasukkan spot sesuai urutan di manifest (bukan urutan selesai diunduh).
  function insertSceneOrdered(scene, order){
    scene._order = order;
    var pos = scenes.length;
    for(var k = 0; k < scenes.length; k++){
      if(scenes[k]._order !== undefined && scenes[k]._order > order){ pos = k; break; }
    }
    scenes.splice(pos, 0, scene);
    if(activeSceneIndex !== -1 && pos <= activeSceneIndex) activeSceneIndex++;
    return pos;
  }

  function uniqueProjectId(title){
    var base = slugify(title).slice(0, 50) || 'proyek';
    var id = base, n = 1;
    while(findProject(id)) id = base + '-' + (++n);
    return id;
  }

  // ---------- Thumbnail ----------
  function computeThumbCrop(w, h, aspect){
    var cw = w * 0.4, ch = cw / aspect;
    if(ch > h){ ch = h; cw = ch * aspect; }
    return { sx: (w - cw) / 2, sy: (h - ch) / 2, sw: cw, sh: ch };
  }
  function computeCoverCrop(w, h, aspect){
    if(w / h > aspect){ var sw = h * aspect; return { sx: (w - sw) / 2, sy: 0, sw: sw, sh: h }; }
    var sh = w / aspect;
    return { sx: 0, sy: (h - sh) / 2, sw: w, sh: sh };
  }
  function sourceSize(src){
    return { w: src.naturalWidth || src.videoWidth || src.width, h: src.naturalHeight || src.videoHeight || src.height };
  }
  function canvasToBlob(canvas, type, quality){
    return new Promise(function(resolve){ canvas.toBlob(function(b){ resolve(b); }, type, quality); });
  }
  function drawToThumbBlob(source, crop){
    var c = document.createElement('canvas');
    c.width = THUMB_W; c.height = THUMB_H;
    var ctx = c.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, THUMB_W, THUMB_H);
    return canvasToBlob(c, 'image/jpeg', 0.82);
  }
  function loadImageFromUrl(url){
    return new Promise(function(resolve, reject){
      var im = new Image();
      im.onload = function(){ resolve(im); };
      im.onerror = function(){ reject(new Error('Gagal memuat ' + url)); };
      im.src = url;
    });
  }
  function processCustomThumb(file){
    return new Promise(function(resolve, reject){
      var reader = new FileReader();
      reader.onerror = function(){ reject(new Error('Gagal membaca gambar.')); };
      reader.onload = function(){
        var im = new Image();
        im.onerror = function(){ reject(new Error('File itu bukan gambar yang valid.')); };
        im.onload = function(){
          var sz = sourceSize(im);
          drawToThumbBlob(im, computeCoverCrop(sz.w, sz.h, THUMB_W / THUMB_H)).then(function(blob){
            resolve({ blob: blob, preview: URL.createObjectURL(blob) });
          });
        };
        im.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }
  function thumbUrl(p){
    if(p._thumbPreview) return p._thumbPreview;
    return p.thumb ? (p.thumb + (p.thumbV ? '?v=' + p.thumbV : '')) : '';
  }
  function initialOf(title){ return ((title || '').trim().charAt(0) || '?').toUpperCase(); }

  // Thumbnail otomatis: potongan kecil dari tengah foto spot pertama.
  function autoThumbFor(p){
    var isCurrent = (p.id === currentProjectId);
    var firstSrc = isCurrent ? (scenes[0] && scenes[0].src) : (p.scenes[0] && p.scenes[0].src);
    if(!firstSrc) return Promise.resolve(null);
    if(p.thumb && p.thumbFrom === firstSrc) return Promise.resolve(null); // sudah sesuai
    var getSource;
    if(isCurrent){
      var s0 = scenes[0];
      getSource = Promise.resolve((s0.type === 'video' && s0.videoEl) ? s0.videoEl : s0.img);
    } else {
      if(VIDEO_EXT.test(firstSrc)) return Promise.resolve(null);
      getSource = loadImageFromUrl(firstSrc);
    }
    return getSource.then(function(src){
      if(!src) return null;
      var sz = sourceSize(src);
      if(!sz.w || !sz.h) return null;
      return drawToThumbBlob(src, computeThumbCrop(sz.w, sz.h, THUMB_W / THUMB_H)).then(function(blob){
        return blob ? { blob: blob, from: firstSrc } : null;
      });
    }).catch(function(err){ console.warn('Thumbnail otomatis gagal:', err); return null; });
  }

  function uploadThumb(p, blob, path, from){
    return fileToBase64(blob).then(function(b64){
      return githubPutFile(path, b64, 'Thumbnail proyek ' + p.title + ' lewat panel admin');
    }).then(function(){
      p.thumb = path; p.thumbV = Date.now(); p.thumbFrom = from;
      p._thumbBlob = null; p._thumbPreview = null;
    });
  }

  // ---------- Ganti nama ruangan ----------
  function sameName(a, b){
    return String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
  }

  // Hotspot menunjuk ruangan lewat NAMA-nya, jadi saat nama berubah semua
  // hotspot yang menuju nama lama ikut diperbarui (kalau tidak, linknya putus).
  function renameScene(scene, rawName){
    var name = String(rawName || '').trim().replace(/\s+/g, ' ');
    if(!name) return { ok: false, error: 'Nama ruangan tidak boleh kosong.' };
    if(name.length > 60) return { ok: false, error: 'Nama ruangan maksimal 60 karakter.' };
    for(var i = 0; i < scenes.length; i++){
      if(scenes[i] !== scene && sameName(scenes[i].name, name)){
        return { ok: false, error: 'Sudah ada ruangan lain bernama "' + scenes[i].name + '". Pilih nama yang berbeda.' };
      }
    }
    var oldName = scene.name;
    if(oldName === name) return { ok: true, changed: false, updatedHotspots: 0 };
    var updated = 0;
    scenes.forEach(function(s){
      (s.hotspots || []).forEach(function(h){
        if(sameName(h.target, oldName)){ h.target = name; updated++; }
      });
    });
    scene.name = name;
    return { ok: true, changed: true, updatedHotspots: updated };
  }

  var sm = {};          // elemen modal ganti nama
  var spotDraft = null; // ruangan yang sedang diganti namanya

  function createSpotModal(){
    sm.modal = mk('div'); sm.modal.id = 'spotModal';
    sm.form = mk('form'); sm.form.id = 'spotModalBox';
    sm.heading = mk('h3', '', 'Ganti Nama Ruangan');
    sm.input = mk('input'); sm.input.type = 'text'; sm.input.maxLength = 60; sm.input.id = 'spotNameInput';
    sm.input.placeholder = 'Misal: Ruang Tamu';
    sm.note = mk('div', 'sm-note', 'Hotspot yang menuju ruangan ini ikut diperbarui otomatis. Nama file foto tidak berubah.');
    sm.error = mk('div'); sm.error.id = 'spotModalError';
    var actions = mk('div'); actions.id = 'spotModalActions';
    sm.cancelBtn = mk('button', 'btn', 'Batal'); sm.cancelBtn.type = 'button';
    sm.saveBtn = mk('button', 'btn', 'Simpan'); sm.saveBtn.type = 'submit';
    actions.appendChild(sm.cancelBtn); actions.appendChild(sm.saveBtn);
    sm.form.appendChild(sm.heading); sm.form.appendChild(sm.input); sm.form.appendChild(sm.note);
    sm.form.appendChild(sm.error); sm.form.appendChild(actions);
    sm.modal.appendChild(sm.form);
    stageNode.appendChild(sm.modal);

    sm.cancelBtn.addEventListener('click', closeSpotModal);
    sm.form.addEventListener('submit', function(e){ e.preventDefault(); submitSpotModal(); });
    sm.input.addEventListener('keydown', function(e){ if(e.key === 'Escape') closeSpotModal(); });
  }

  function openSpotModal(scene){
    if(!(MODE_EDITOR && isAdminLoggedIn())) return;
    if(currentProjectId && sceneLoadedCount < SCENE_MANIFEST.length){
      alert('Ruangan lain masih dimuat. Tunggu sampai selesai supaya semua hotspot ikut diperbarui, lalu coba lagi.');
      return;
    }
    spotDraft = scene;
    sm.input.value = scene.name;
    sm.error.textContent = '';
    sm.modal.classList.add('on');
    sm.input.focus();
    if(sm.input.select) sm.input.select();
  }

  function closeSpotModal(){
    sm.modal.classList.remove('on');
    spotDraft = null;
  }

  function submitSpotModal(){
    if(!spotDraft) return;
    if(scenes.indexOf(spotDraft) === -1){ closeSpotModal(); return; }
    var res = renameScene(spotDraft, sm.input.value);
    if(!res.ok){ sm.error.textContent = res.error; return; }
    closeSpotModal();
    if(res.changed){
      renderScenePanel();
      rebuildHotspotMarkers();
    }
  }

  // ======================================================================
  // DENAH — beberapa denah (lantai) per proyek. Tiap ruangan punya satu
  // titik di salah satu denah, plus (opsional) arah, sehingga denah
  // menunjukkan lokasi dan arah pandang ruangan yang sedang dilihat.
  //   project.plans = [ { id, label, src, v } ]
  //   scene.plan    = { floor, x, y, heading }   (x,y = 0..1 dari lebar/tinggi gambar)
  // ======================================================================
  var PLAN_MAX_PX = 1600;
  var planState = { floorId: null, placing: false, expanded: false, lastActive: null, lastCone: null };
  var pw = {};              // elemen widget denah
  var pl = {};              // elemen modal kelola denah
  var pendingPlanOp = null;

  function normDeg360(d){ d = d % 360; return d < 0 ? d + 360 : d; }

  // Sudut kerucut di denah (searah jarum jam dari "atas denah"). Menambah yaw =
  // menoleh ke kiri, jadi arahnya = heading - yaw. Saat yaw == heading, kerucut
  // menunjuk lurus ke atas.
  function planConeAngle(heading, yawNow){ return normalizeDeg180(heading - yawNow); }

  function normalizePlans(list){
    var out = [], seen = {};
    (Array.isArray(list) ? list : []).forEach(function(f, i){
      if(!f || typeof f !== 'object' || typeof f.src !== 'string' || !f.src) return;
      var label = (typeof f.label === 'string' && f.label.trim()) ? f.label.trim().slice(0, 40) : ('Lantai ' + (i + 1));
      var id = (typeof f.id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,40}$/.test(f.id)) ? f.id : slugify(label).slice(0, 28);
      var base = id, n = 1;
      while(seen[id]) id = base + '-' + (++n);
      seen[id] = true;
      var fl = { id: id, label: label, src: f.src };
      if(typeof f.v === 'number') fl.v = f.v;
      out.push(fl);
    });
    return out;
  }

  function normalizeScenePlan(p){
    if(!p || typeof p !== 'object') return undefined;
    if(typeof p.floor !== 'string' || !p.floor) return undefined;
    if(typeof p.x !== 'number' || typeof p.y !== 'number' || !isFinite(p.x) || !isFinite(p.y)) return undefined;
    var out = { floor: p.floor, x: Math.min(1, Math.max(0, p.x)), y: Math.min(1, Math.max(0, p.y)) };
    if(typeof p.heading === 'number' && isFinite(p.heading)) out.heading = normDeg360(p.heading);
    return out;
  }

  function currentPlans(){
    var p = currentProjectId ? findProject(currentProjectId) : null;
    if(!p) return [];
    if(!p.plans) p.plans = [];
    return p.plans;
  }

  function planImgUrl(f){
    if(f._preview) return f._preview;
    return f.src ? (f.src + (f.v ? '?v=' + f.v : '')) : '';
  }

  function floorsWithImage(){
    return currentPlans().filter(function(f){ return !!planImgUrl(f); });
  }

  function uniqueFloorId(plans, label){
    var base = slugify(label).slice(0, 28) || 'lantai';
    var id = base, n = 1;
    while(plans.some(function(f){ return f.id === id; })) id = base + '-' + (++n);
    return id;
  }

  // Denah dikecilkan (maks 1600px) dan diberi latar putih supaya ringan.
  function processPlanImage(file){
    return new Promise(function(resolve, reject){
      var reader = new FileReader();
      reader.onerror = function(){ reject(new Error('Gagal membaca gambar.')); };
      reader.onload = function(){
        var im = new Image();
        im.onerror = function(){ reject(new Error('File itu bukan gambar yang valid.')); };
        im.onload = function(){
          var sz = sourceSize(im);
          var scale = Math.min(1, PLAN_MAX_PX / Math.max(sz.w, sz.h));
          var w = Math.max(1, Math.round(sz.w * scale)), h = Math.max(1, Math.round(sz.h * scale));
          var c = document.createElement('canvas');
          c.width = w; c.height = h;
          var ctx = c.getContext('2d');
          ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h);
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(im, 0, 0, w, h);
          canvasToBlob(c, 'image/jpeg', 0.88).then(function(blob){
            resolve({ blob: blob, preview: URL.createObjectURL(blob) });
          });
        };
        im.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  // ---------- Widget denah (terlihat oleh pengunjung) ----------
  function createPlanUI(){
    pw.root = mk('div'); pw.root.id = 'planWidget';
    pw.root.style.display = 'none';

    var bar = mk('div', 'plan-bar');
    pw.tabs = mk('div', 'plan-tabs'); pw.tabs.id = 'planTabs';
    var tools = mk('div', 'plan-tools');
    pw.manageBtn = mk('button', 'plan-btn', '⚙'); pw.manageBtn.id = 'planManageBtn'; pw.manageBtn.type = 'button';
    pw.manageBtn.title = 'Kelola denah (tambah/hapus lantai)';
    pw.placeBtn = mk('button', 'plan-btn', '📍'); pw.placeBtn.id = 'planPlaceBtn'; pw.placeBtn.type = 'button';
    pw.placeBtn.title = 'Atur titik ruangan ini di denah';
    pw.expandBtn = mk('button', 'plan-btn', '⤢'); pw.expandBtn.id = 'planExpandBtn'; pw.expandBtn.type = 'button';
    pw.expandBtn.title = 'Perbesar / perkecil denah';
    tools.appendChild(pw.manageBtn); tools.appendChild(pw.placeBtn); tools.appendChild(pw.expandBtn);
    bar.appendChild(pw.tabs); bar.appendChild(tools);

    pw.adminBar = mk('div', 'plan-adminbar'); pw.adminBar.id = 'planAdminBar';
    pw.hint = mk('div', 'plan-hint'); pw.hint.id = 'planHint';
    pw.dirBtn = mk('button', 'plan-btn wide', '🧭 Atur arah'); pw.dirBtn.id = 'planDirBtn'; pw.dirBtn.type = 'button';
    pw.delBtn = mk('button', 'plan-btn wide', '✕ Hapus titik'); pw.delBtn.id = 'planDelBtn'; pw.delBtn.type = 'button';
    pw.adminBar.appendChild(pw.hint); pw.adminBar.appendChild(pw.dirBtn); pw.adminBar.appendChild(pw.delBtn);

    pw.stage = mk('div', 'plan-stage'); pw.stage.id = 'planStage';
    pw.img = mk('img'); pw.img.id = 'planImg'; pw.img.alt = 'Denah';
    pw.dots = mk('div', 'plan-dots'); pw.dots.id = 'planDots';
    pw.stage.appendChild(pw.img); pw.stage.appendChild(pw.dots);
    pw.empty = mk('div', 'plan-empty', 'Belum ada denah. Klik ⚙ untuk menambah.'); pw.empty.id = 'planEmpty';

    pw.root.appendChild(bar); pw.root.appendChild(pw.adminBar);
    pw.root.appendChild(pw.stage); pw.root.appendChild(pw.empty);
    stageNode.appendChild(pw.root);

    pw.expandBtn.addEventListener('click', function(){ planState.expanded = !planState.expanded; refreshPlan(); });
    pw.manageBtn.addEventListener('click', openPlanModal);

    pw.placeBtn.addEventListener('click', function(){
      if(!planState.placing){
        if(!scenes[activeSceneIndex]){ alert('Buka salah satu ruangan dulu, lalu atur titiknya.'); return; }
        if(!floorsWithImage().length){ alert('Tambahkan denah dulu lewat tombol ⚙.'); return; }
        planState.placing = true;
      } else {
        planState.placing = false;
      }
      refreshPlan();
    });

    // Memasang / memindahkan titik ruangan yang sedang dilihat.
    pw.stage.addEventListener('click', function(ev){
      if(!planState.placing || !(MODE_EDITOR && isAdminLoggedIn())) return;
      if(ev.target && /plan-dot|plan-cone/.test(String(ev.target.className))) return;
      var s = scenes[activeSceneIndex];
      var f = planState.floorId;
      if(!s || !f) return;
      var r = pw.img.getBoundingClientRect();
      if(!r.width || !r.height) return;
      var x = Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width));
      var y = Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height));
      var keepHeading = (s.plan && typeof s.plan.heading === 'number') ? s.plan.heading : undefined;
      s.plan = { floor: f, x: x, y: y };
      if(keepHeading !== undefined) s.plan.heading = keepHeading;
      refreshPlan();
    });

    // Arah: admin memutar tampilan 360 sampai menghadap "atas denah", lalu menekan ini.
    pw.dirBtn.addEventListener('click', function(){
      var s = scenes[activeSceneIndex];
      if(!s || !s.plan){ alert('Pasang titik ruangan ini di denah dulu (klik pada denah).'); return; }
      s.plan.heading = normDeg360(yaw);
      refreshPlan();
    });
    pw.delBtn.addEventListener('click', function(){
      var s = scenes[activeSceneIndex];
      if(!s || !s.plan) return;
      delete s.plan;
      refreshPlan();
    });
  }

  function refreshPlan(){
    if(!pw.root) return;
    var proj = currentProjectId ? findProject(currentProjectId) : null;
    var admin = MODE_EDITOR && isAdminLoggedIn();
    var floors = proj ? floorsWithImage() : [];
    var placedAny = scenes.some(function(s){
      return s.plan && floors.some(function(f){ return f.id === s.plan.floor; });
    });
    var visible = !!proj && ((floors.length > 0 && placedAny) || admin);
    pw.root.style.display = visible ? 'flex' : 'none';
    if(!visible){ planState.placing = false; pw.cone = null; return; }
    if(!admin) planState.placing = false;

    var active = scenes[activeSceneIndex] || null;
    if(active !== planState.lastActive){
      planState.lastActive = active;
      if(active && active.plan && floors.some(function(f){ return f.id === active.plan.floor; })) planState.floorId = active.plan.floor;
    }
    if(!floors.some(function(f){ return f.id === planState.floorId; })) planState.floorId = floors.length ? floors[0].id : null;

    pw.root.className = ((planState.expanded || planState.placing) ? 'expanded' : '') + (planState.placing ? ' placing' : '') + (admin ? ' admin' : '');
    pw.manageBtn.style.display = admin ? '' : 'none';
    pw.placeBtn.style.display = admin ? '' : 'none';
    pw.placeBtn.classList.toggle('active', planState.placing);
    pw.adminBar.style.display = (admin && planState.placing) ? 'flex' : 'none';

    pw.tabs.innerHTML = '';
    if(floors.length > 1){
      floors.forEach(function(f){
        var b = mk('button', 'plan-tab' + (f.id === planState.floorId ? ' active' : ''), f.label);
        b.type = 'button';
        b.addEventListener('click', function(){ planState.floorId = f.id; refreshPlan(); });
        pw.tabs.appendChild(b);
      });
    } else if(floors.length === 1){
      pw.tabs.appendChild(mk('span', 'plan-tab-label', floors[0].label));
    }

    var cur = null;
    floors.forEach(function(f){ if(f.id === planState.floorId) cur = f; });
    pw.stage.style.display = cur ? '' : 'none';
    pw.empty.style.display = (!cur && admin) ? '' : 'none';
    var url = cur ? planImgUrl(cur) : '';
    if(url && pw.imgSrc !== url){ pw.img.src = url; pw.imgSrc = url; }

    pw.dots.innerHTML = '';
    pw.cone = null; planState.lastCone = null;
    if(cur){
      scenes.forEach(function(s){
        if(!s.plan || s.plan.floor !== cur.id) return;
        var dot = mk('div', 'plan-dot' + (s === active ? ' active' : ''));
        dot.style.left = (s.plan.x * 100) + '%';
        dot.style.top = (s.plan.y * 100) + '%';
        dot.title = s.name;
        if(s === active && typeof s.plan.heading === 'number'){
          var cone = mk('div', 'plan-cone');
          dot.appendChild(cone);
          pw.cone = cone;
        }
        dot.addEventListener('click', function(ev){
          ev.stopPropagation();
          var idx = scenes.indexOf(s);
          if(idx !== -1 && idx !== activeSceneIndex) switchScene(idx);
        });
        pw.dots.appendChild(dot);
      });
    }
    pw.hint.textContent = (planState.placing && active)
      ? ('Klik denah untuk memasang titik "' + active.name + '". Untuk arah: putar tampilan 360 sampai menghadap ke ATAS denah, lalu klik "Atur arah".')
      : '';
    updatePlanCone();
  }

  // Dipanggil tiap frame: memutar kerucut mengikuti arah pandang.
  function updatePlanCone(){
    if(!pw.cone) return;
    var s = scenes[activeSceneIndex];
    if(!s || !s.plan || typeof s.plan.heading !== 'number') return;
    var ang = planConeAngle(s.plan.heading, yaw);
    if(planState.lastCone === null || Math.abs(ang - planState.lastCone) > 0.4){
      pw.cone.style.transform = 'rotate(' + ang.toFixed(1) + 'deg)';
      planState.lastCone = ang;
    }
  }

  // ---------- Modal kelola denah (admin) ----------
  function createPlanModal(){
    pl.modal = mk('div'); pl.modal.id = 'planModal';
    pl.box = mk('div'); pl.box.id = 'planModalBox';
    pl.heading = mk('h3', '', 'Denah Proyek');
    pl.note = mk('div', 'sm-note', 'Tambahkan denah tiap lantai (JPG/PNG). Gambar otomatis dikecilkan supaya ringan. Urutan di sini = urutan tab.');
    pl.list = mk('div'); pl.list.id = 'planList';
    pl.addBtn = mk('button', 'btn', '+ Tambah Lantai'); pl.addBtn.id = 'planAddBtn'; pl.addBtn.type = 'button';
    pl.error = mk('div'); pl.error.id = 'planModalError';
    var actions = mk('div'); actions.id = 'planModalActions';
    pl.doneBtn = mk('button', 'btn', 'Selesai'); pl.doneBtn.type = 'button';
    actions.appendChild(pl.doneBtn);
    pl.box.appendChild(pl.heading); pl.box.appendChild(pl.note); pl.box.appendChild(pl.list);
    pl.box.appendChild(pl.addBtn); pl.box.appendChild(pl.error); pl.box.appendChild(actions);
    pl.modal.appendChild(pl.box);
    stageNode.appendChild(pl.modal);

    pl.fileInput = mk('input'); pl.fileInput.type = 'file'; pl.fileInput.accept = 'image/*';
    pl.fileInput.id = 'planFileInput'; pl.fileInput.style.display = 'none';
    stageNode.appendChild(pl.fileInput);

    // .click() dipanggil LANGSUNG dari klik tombol (tanpa prompt() di antaranya)
    // supaya jendela pilih file tidak diblokir browser.
    pl.addBtn.addEventListener('click', function(){ pendingPlanOp = { type: 'add' }; pl.fileInput.click(); });
    pl.doneBtn.addEventListener('click', function(){ pl.modal.classList.remove('on'); });
    pl.fileInput.addEventListener('change', function(e){
      var file = e.target.files && e.target.files[0];
      pl.fileInput.value = '';
      var op = pendingPlanOp; pendingPlanOp = null;
      if(!file || !op || !currentProjectId) return;
      pl.error.textContent = 'Memproses gambar…';
      processPlanImage(file).then(function(res){
        pl.error.textContent = '';
        var plans = currentPlans();
        if(op.type === 'add'){
          var label = 'Lantai ' + (plans.length + 1);
          plans.push({ id: uniqueFloorId(plans, label), label: label, _blob: res.blob, _preview: res.preview });
        } else {
          op.floor._blob = res.blob; op.floor._preview = res.preview;
        }
        metaDirty = true;
        renderPlanList();
        refreshPlan();
      }).catch(function(err){ pl.error.textContent = err.message; });
    });
  }

  function openPlanModal(){
    if(!(MODE_EDITOR && isAdminLoggedIn()) || !currentProjectId) return;
    pl.error.textContent = '';
    renderPlanList();
    pl.modal.classList.add('on');
  }

  function renderPlanList(){
    pl.list.innerHTML = '';
    var plans = currentPlans();
    if(!plans.length) pl.list.appendChild(mk('div', 'sm-note', 'Belum ada denah.'));
    plans.forEach(function(f, i){
      var row = mk('div', 'plan-row');
      var th = mk('div', 'plan-row-thumb');
      var url = planImgUrl(f);
      if(url){ var im = mk('img'); im.alt = ''; im.src = url; th.appendChild(im); }
      var input = mk('input'); input.type = 'text'; input.maxLength = 40; input.value = f.label;
      input.addEventListener('change', function(){
        var v = input.value.trim().slice(0, 40);
        if(!v){ input.value = f.label; return; }
        if(v !== f.label){ f.label = v; metaDirty = true; refreshPlan(); }
      });
      function btn(text, title, fn){
        var b = mk('button', 'plan-btn wide', text); b.type = 'button'; b.title = title;
        b.addEventListener('click', fn);
        return b;
      }
      row.appendChild(th); row.appendChild(input);
      if(i > 0) row.appendChild(btn('↑', 'Geser ke atas', function(){ movePlan(i, -1); }));
      if(i < plans.length - 1) row.appendChild(btn('↓', 'Geser ke bawah', function(){ movePlan(i, 1); }));
      row.appendChild(btn('Ganti', 'Ganti gambar denah', function(){ pendingPlanOp = { type: 'replace', floor: f }; pl.fileInput.click(); }));
      row.appendChild(btn('✕', 'Hapus lantai ini', function(){ deleteFloor(f); }));
      pl.list.appendChild(row);
    });
  }

  function movePlan(i, dir){
    var plans = currentPlans(), j = i + dir;
    if(j < 0 || j >= plans.length) return;
    var tmp = plans[i]; plans[i] = plans[j]; plans[j] = tmp;
    metaDirty = true;
    renderPlanList();
    refreshPlan();
  }

  function deleteFloor(f){
    var affected = scenes.filter(function(s){ return s.plan && s.plan.floor === f.id; });
    var msg = 'Hapus denah "' + f.label + '"?' + (affected.length ? '\n\n' + affected.length + ' titik ruangan di denah ini ikut dihapus.' : '') + '\n\nFile gambarnya baru dihapus dari GitHub saat Anda menekan "Simpan ke GitHub".';
    if(!confirm(msg)) return;
    affected.forEach(function(s){ delete s.plan; });
    var plans = currentPlans();
    var idx = plans.indexOf(f);
    if(idx !== -1) plans.splice(idx, 1);
    metaDirty = true;
    renderPlanList();
    refreshPlan();
  }

  // ======================================================================
  // MOOD — suasana berbeda (Pagi / Siang / Malam, dst.) untuk spot yang sama.
  //   project.moods = [ { id, label, icon } ]    moods[0] = mood UTAMA (foto di scene.src)
  //   scene.moods[moodId]   = foto 360° versi mood itu
  //   option.moods[moodId]  = overlay material versi mood itu (pencahayaannya cocok)
  // Semua foto mood harus dirender dari kamera & arah yang SAMA dengan foto utama.
  // Foto mood dimuat saat dibutuhkan (bukan di awal) supaya tur tetap ringan.
  // ======================================================================
  var MOOD_MAX = 6;
  var MOOD_PRESETS = [['☀️', 'Pagi'], ['🌤️', 'Siang'], ['🌇', 'Sore'], ['🌙', 'Malam'], ['⛅', 'Mendung'], ['✨', 'Spesial']];
  var currentMood = null;        // id mood yang dipilih pengunjung (null = mood utama)
  var moodToken = 0;             // membatalkan pemuatan / prefetch mood yang sudah usang
  var moodLoadingCount = 0;
  var moodBarEl = null, moodToastEl = null, moodToastTimer = null;
  var shownMedia = null;         // media yang sedang tampil di lapisan dasar
  var sceneSwitchToken = 0;
  var mdm = {}, smm = {};        // modal kelola mood proyek / mood ruangan
  var pendingMoodOp = null;

  function adminOn(){ return MODE_EDITOR && isAdminLoggedIn(); }

  function normalizeMoods(list){
    var out = [], seen = {};
    (Array.isArray(list) ? list : []).forEach(function(m, i){
      if(out.length >= MOOD_MAX || !m || typeof m !== 'object') return;
      var label = (typeof m.label === 'string' && m.label.trim()) ? m.label.trim().slice(0, 24) : ('Mood ' + (i + 1));
      var id = (typeof m.id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,30}$/.test(m.id)) ? m.id : slugify(label).slice(0, 24);
      var base = id, n = 1;
      while(seen[id]) id = base + '-' + (++n);
      seen[id] = true;
      var icon = (typeof m.icon === 'string' && m.icon.trim()) ? Array.from(m.icon.trim()).slice(0, 3).join('') : '🌓';
      out.push({ id: id, label: label, icon: icon });
    });
    return out;
  }

  function normalizeMoodMap(o){
    var out = null;
    if(o && typeof o === 'object' && !Array.isArray(o)){
      Object.keys(o).forEach(function(k){
        if(/^[A-Za-z0-9][A-Za-z0-9_-]{0,30}$/.test(k) && typeof o[k] === 'string' && o[k]){ out = out || {}; out[k] = o[k]; }
      });
    }
    return out;
  }

  function toMoodStates(map){
    var out = {};
    if(map) Object.keys(map).forEach(function(k){ out[k] = { src: map[k], status: 'idle', media: null }; });
    return out;
  }

  // nilai di manifest berupa string path; di memori berupa objek { src, media, ... }
  function moodEntrySrc(v){ return typeof v === 'string' ? v : ((v && v.src) || ''); }

  function currentMoods(){
    var p = currentProjectId ? findProject(currentProjectId) : null;
    return (p && p.moods) ? p.moods : [];
  }
  function isMainMood(id){
    var ms = currentMoods();
    return ms.length ? ms[0].id === id : true;
  }
  // Mood yang sedang berlaku; null kalau proyek tidak punya (minimal 2) mood.
  function wantedMood(){
    var ms = currentMoods();
    if(ms.length < 2) return null;
    for(var i = 0; i < ms.length; i++) if(ms[i].id === currentMood) return currentMood;
    return ms[0].id;
  }
  function moodLabel(id){
    var ms = currentMoods();
    for(var i = 0; i < ms.length; i++) if(ms[i].id === id) return ms[i].label;
    return id;
  }

  // ---------- media yang harus tampil ----------
  function mainMediaOf(scene){ return { type: scene.type, img: scene.img, videoEl: scene.videoEl }; }
  function sameMedia(a, b){ return !!a && !!b && a.img === b.img && a.videoEl === b.videoEl; }

  function displayMediaFor(scene){
    var m = wantedMood();
    if(m && !isMainMood(m)){
      var e = scene.moods && scene.moods[m];
      if(e && e.status === 'ready' && e.media) return e.media;
    }
    return mainMediaOf(scene);
  }

  function optHasMood(opt, moodId){
    if(!moodId || isMainMood(moodId)) return true;
    var e = opt.moods && opt.moods[moodId];
    return !!(e && (e.src || e.media));
  }
  function optMediaFor(opt, moodId){
    if(!moodId || isMainMood(moodId)){
      return (opt.img || opt.videoEl) ? { type: opt.type, img: opt.img, videoEl: opt.videoEl } : null;
    }
    var e = opt.moods && opt.moods[moodId];
    return (e && e.status === 'ready' && e.media) ? e.media : null;
  }

  function ensureMoodEntry(e, label){
    if(!e) return Promise.resolve(false);
    if(e.status === 'ready') return Promise.resolve(true);
    if(e.status === 'error') return Promise.resolve(false);
    if(e._p) return e._p;
    if(!e.src){ e.status = 'error'; return Promise.resolve(false); }
    e.status = 'loading';
    e._p = new Promise(function(resolve){
      loadMediaEntry(e.src, label, function(media){
        e.media = media; e.status = 'ready'; e._p = null; resolve(true);
      }, function(){
        e.status = 'error'; e._p = null; resolve(false);
      });
    });
    return e._p;
  }
  function ensureSceneMood(scene, moodId){ return ensureMoodEntry(scene.moods && scene.moods[moodId], moodId); }
  function ensureOptionMood(opt, moodId){
    if(!moodId || isMainMood(moodId)) return Promise.resolve(!!(opt.img || opt.videoEl));
    return ensureMoodEntry(opt.moods && opt.moods[moodId], moodId);
  }

  // ---------- menampilkan foto dasar ----------
  function playShown(media){
    shownMedia = media;
    if(media.type === 'video' && media.videoEl){
      activeVideoEl = media.videoEl;
      media.videoEl.currentTime = 0;
      var p = media.videoEl.play();
      if(p && p.catch){ p.catch(function(){ playFallbackBtn.classList.add('on'); }); }
    } else {
      activeVideoEl = null;
    }
  }

  // Crossfade lapisan dasar ke foto yang sesuai mood terpilih (ruangan yang sama).
  function crossfadeBase(scene){
    var media = displayMediaFor(scene);
    if(sameMedia(media, shownMedia)) return;
    var prevMedia = shownMedia;
    var src = (media.type === 'video' && media.videoEl) ? media.videoEl : media.img;
    startCrossfade(src, function(){
      if(prevMedia && prevMedia.type === 'video' && prevMedia.videoEl && prevMedia.videoEl !== media.videoEl) prevMedia.videoEl.pause();
      playShown(media);
    });
  }

  function switchScene(i){
    if(i === activeSceneIndex || !scenes[i] || transition) return;
    var next = scenes[i];
    var m = wantedMood();
    var e = (m && !isMainMood(m) && next.moods) ? next.moods[m] : null;
    if(e && e.status !== 'ready' && e.status !== 'error'){
      // Foto mood ruangan tujuan belum ada di memori: tunggu dulu supaya tidak "berkedip" ke foto utama.
      var tok = ++sceneSwitchToken;
      setMoodLoading(true);
      ensureSceneMood(next, m).then(function(){
        setMoodLoading(false);
        if(tok !== sceneSwitchToken) return;      // pengguna sudah memilih hal lain
        var idx = scenes.indexOf(next);
        if(idx !== -1) switchScene(idx);
      });
      return;
    }
    sceneSwitchToken++;
    switchSceneNow(i);
  }

  function switchSceneNow(i){
    if(i < 0 || i === activeSceneIndex || !scenes[i] || transition) return;
    playFallbackBtn.classList.remove('on');
    var next = scenes[i];
    var prevMedia = shownMedia;
    var media = displayMediaFor(next);
    var incomingSource = (media.type === 'video' && media.videoEl) ? media.videoEl : media.img;

    startCrossfade(incomingSource, function(){
      if(prevMedia && prevMedia.type === 'video' && prevMedia.videoEl && prevMedia.videoEl !== media.videoEl) prevMedia.videoEl.pause();
      playShown(media);
      var nowIdx = scenes.indexOf(next);
      if(nowIdx === -1) return;
      activeSceneIndex = nowIdx;
      renderScenePanel();
      rebuildHotspotMarkers();
      rebuildZoneMarkers();
      syncZoneOverlays(next);
      var m = wantedMood();
      if(m && !isMainMood(m)) startMoodPrefetch(m, moodToken);
    });
  }

  // ---------- memilih mood ----------
  function setMood(id){
    var ms = currentMoods();
    if(ms.length < 2 || !ms.some(function(m){ return m.id === id; })) return;
    if(wantedMood() === id) return;
    currentMood = id;
    moodToken++;
    closeZonePopup();
    refreshMoodBar();
    applyMoodToActiveScene();
  }

  function applyMoodToActiveScene(){
    var scene = scenes[activeSceneIndex];
    if(!scene) return;
    var m = wantedMood();
    var tok = moodToken;
    function go(){
      if(tok !== moodToken) return;
      if(transition){ setTimeout(go, 80); return; }          // tunggu crossfade yang sedang berjalan
      if(scenes[activeSceneIndex] !== scene) return;         // sudah pindah ruangan
      crossfadeBase(scene);
      syncZoneOverlays(scene);
      if(m && !isMainMood(m)) startMoodPrefetch(m, tok);
    }
    var e = (m && !isMainMood(m) && scene.moods) ? scene.moods[m] : null;
    if(e && e.status !== 'ready' && e.status !== 'error'){
      setMoodLoading(true);
      ensureSceneMood(scene, m).then(function(ok){
        setMoodLoading(false);
        if(!ok && tok === moodToken) moodToast('Foto "' + moodLabel(m) + '" untuk ruangan ini gagal dimuat.');
        go();
      });
    } else {
      go();
    }
  }

  // Memuat foto mood untuk ruangan lain satu per satu di latar belakang.
  function startMoodPrefetch(m, tok){
    if(!m || isMainMood(m)) return;
    var list = scenes.slice();
    (function next(i){
      if(tok !== moodToken || i >= list.length) return;
      var s = list[i], e = s.moods && s.moods[m];
      if(e && e.status !== 'ready' && e.status !== 'error' && scenes.indexOf(s) !== -1){
        ensureSceneMood(s, m).then(function(){ next(i + 1); });
      } else {
        next(i + 1);
      }
    })(0);
  }

  // ---------- overlay material per mood ----------
  function applyOverlayMedia(scene, zone, wantKey, media){
    var source = (media.type === 'video' && media.videoEl) ? media.videoEl : media.img;
    setZoneOverlay(scene, zone.id, source, true);
    zoneLayerState[zoneStateKey(scene, zone.id)]._key = wantKey;
  }
  function hideZoneOverlay(scene, zone){
    if(zoneLayerState[zoneStateKey(scene, zone.id)]) setZoneOverlay(scene, zone.id, null, false);
  }

  // Menyelaraskan overlay material sebuah ruangan dengan mood yang berlaku.
  function syncZoneOverlays(scene){
    if(!scene || !scene.materialZones) return;
    var m = wantedMood();
    var tok = moodToken;
    scene.materialZones.forEach(function(zone){
      var def = zone.options[0] && zone.options[0].key;
      var selKey = scene.selection[zone.id];
      if(!selKey || selKey === def){ hideZoneOverlay(scene, zone); return; }
      var opt = zone.options.filter(function(o){ return o.key === selKey; })[0];
      if(!opt){ hideZoneOverlay(scene, zone); return; }
      if(m && !isMainMood(m) && !optHasMood(opt, m)){
        // pilihan ini tidak punya overlay untuk mood ini -> kembali ke default
        hideZoneOverlay(scene, zone);
        scene.selection[zone.id] = def;
        return;
      }
      var wantKey = (m || '') + '|' + selKey;
      var st = zoneLayerState[zoneStateKey(scene, zone.id)];
      if(st && st._key === wantKey && st.target === 1) return;        // sudah benar, tidak perlu unggah ulang tekstur
      var media = optMediaFor(opt, m);
      if(media){ applyOverlayMedia(scene, zone, wantKey, media); return; }
      hideZoneOverlay(scene, zone);
      ensureOptionMood(opt, m).then(function(ok){
        if(tok !== moodToken || scenes[activeSceneIndex] !== scene) return;
        if(!ok){ scene.selection[zone.id] = def; return; }
        if(scene.selection[zone.id] !== selKey) return;
        var mm = optMediaFor(opt, m);
        if(mm) applyOverlayMedia(scene, zone, wantKey, mm);
      });
    });
  }

  // Applying a zone selection just fades a small overlay layer in/out — the
  // base photo and every OTHER zone's overlay stay exactly as they are.
  function applyZoneSelection(zoneIndex, optionKey){
    var scene = scenes[activeSceneIndex];
    var zone = scene.materialZones[zoneIndex];
    if(scene.selection[zone.id] === optionKey) return;
    var opt = zone.options.filter(function(o){ return o.key === optionKey; })[0];
    if(!opt) return;

    if(optionKey === zone.options[0].key){
      // Back to "Default" — just fade the overlay out, base photo shows through.
      setZoneOverlay(scene, zone.id, null, false);
      scene.selection[zone.id] = optionKey;
      return;
    }

    var m = wantedMood();
    var moodId = (m && !isMainMood(m)) ? m : null;
    if(moodId && !optHasMood(opt, moodId)){
      alert('Pilihan ini belum punya overlay untuk mood "' + moodLabel(moodId) + '".');
      return;
    }
    if(!moodId && !opt.img && !opt.videoEl){
      alert('Pilihan ini belum punya gambar. Buka mode "Zona Material" lalu klik titik ini untuk menambahkan gambarnya.');
      return;
    }

    var wantKey = (m || '') + '|' + optionKey;
    scene.selection[zone.id] = optionKey;
    var media = optMediaFor(opt, moodId);
    if(media){ applyOverlayMedia(scene, zone, wantKey, media); return; }
    var tok = moodToken;
    ensureOptionMood(opt, moodId).then(function(ok){
      if(!ok){
        if(scene.selection[zone.id] === optionKey) scene.selection[zone.id] = zone.options[0].key;
        moodToast('Overlay "' + opt.label + '" untuk mood ini gagal dimuat.');
        return;
      }
      if(tok !== moodToken || scene.selection[zone.id] !== optionKey) return;
      var mm = optMediaFor(opt, moodId);
      if(mm) applyOverlayMedia(scene, zone, wantKey, mm);
    });
  }

  // ---------- bilah mood untuk pengunjung ----------
  function createMoodUI(){
    moodBarEl = mk('div'); moodBarEl.id = 'moodBar'; moodBarEl.style.display = 'none';
    stageNode.appendChild(moodBarEl);
    moodToastEl = mk('div'); moodToastEl.id = 'moodToast';
    stageNode.appendChild(moodToastEl);
  }

  function setMoodLoading(on){
    moodLoadingCount = Math.max(0, moodLoadingCount + (on ? 1 : -1));
    refreshMoodBar();
  }

  function moodToast(msg){
    if(!moodToastEl) return;
    moodToastEl.textContent = msg;
    moodToastEl.className = 'on';
    clearTimeout(moodToastTimer);
    moodToastTimer = setTimeout(function(){ moodToastEl.className = ''; }, 3500);
  }

  function refreshMoodBar(){
    if(!moodBarEl) return;
    var ms = currentMoods();
    var show = !!currentProjectId && ms.length >= 2;
    moodBarEl.style.display = show ? 'flex' : 'none';
    moodBarEl.innerHTML = '';
    if(!show) return;
    var active = wantedMood();
    var scene = scenes[activeSceneIndex];
    ms.forEach(function(m, i){
      var cls = 'mood-pill' + (m.id === active ? ' active' : '');
      if(m.id === active && moodLoadingCount > 0) cls += ' loading';
      if(i > 0 && scene && !(scene.moods && scene.moods[m.id])) cls += ' missing';
      var b = mk('button', cls);
      b.type = 'button';
      b.title = m.label + ((i > 0 && scene && !(scene.moods && scene.moods[m.id])) ? ' (belum ada untuk ruangan ini)' : '');
      b.appendChild(mk('span', 'mood-ic', m.icon));
      b.appendChild(mk('span', 'mood-lb', m.label));
      b.addEventListener('click', function(){ setMood(m.id); });
      moodBarEl.appendChild(b);
    });
  }

  // ---------- admin: mengelola daftar mood proyek ----------
  function createMoodModals(){
    mdm.modal = mk('div'); mdm.modal.id = 'moodsModal';
    mdm.box = mk('div'); mdm.box.id = 'moodsModalBox';
    mdm.heading = mk('h3', '', 'Mood Proyek');
    mdm.note = mk('div', 'sm-note', 'Mood pertama = foto utama yang sekarang. Tambahkan mood lain (misal Malam), lalu upload fotonya per ruangan lewat Edit › "Mood Ruangan Ini". Foto tiap mood harus dirender dari kamera & arah yang sama dengan foto utama.');
    mdm.list = mk('div'); mdm.list.id = 'moodsList';
    mdm.addBtn = mk('button', 'btn', '+ Tambah Mood'); mdm.addBtn.id = 'moodsAddBtn'; mdm.addBtn.type = 'button';
    mdm.error = mk('div'); mdm.error.id = 'moodsModalError';
    var a1 = mk('div'); a1.id = 'moodsModalActions';
    mdm.doneBtn = mk('button', 'btn', 'Selesai'); mdm.doneBtn.type = 'button';
    a1.appendChild(mdm.doneBtn);
    [mdm.heading, mdm.note, mdm.list, mdm.addBtn, mdm.error, a1].forEach(function(n){ mdm.box.appendChild(n); });
    mdm.modal.appendChild(mdm.box);
    stageNode.appendChild(mdm.modal);
    mdm.addBtn.addEventListener('click', addMood);
    mdm.doneBtn.addEventListener('click', function(){ mdm.modal.classList.remove('on'); });

    smm.modal = mk('div'); smm.modal.id = 'spotMoodsModal';
    smm.box = mk('div'); smm.box.id = 'spotMoodsBox';
    smm.heading = mk('h3', '', 'Mood Ruangan');
    smm.note = mk('div', 'sm-note', 'Upload foto 360° tiap mood untuk ruangan ini. Dirender dari kamera & arah yang sama dengan foto utama, kalau tidak hotspot akan terlihat bergeser.');
    smm.body = mk('div'); smm.body.id = 'spotMoodsBody';
    smm.error = mk('div'); smm.error.id = 'spotMoodsError';
    var a2 = mk('div'); a2.id = 'spotMoodsActions';
    smm.doneBtn = mk('button', 'btn', 'Selesai'); smm.doneBtn.type = 'button';
    a2.appendChild(smm.doneBtn);
    [smm.heading, smm.note, smm.body, smm.error, a2].forEach(function(n){ smm.box.appendChild(n); });
    smm.modal.appendChild(smm.box);
    stageNode.appendChild(smm.modal);
    smm.fileInput = mk('input'); smm.fileInput.type = 'file'; smm.fileInput.accept = 'image/*,video/*';
    smm.fileInput.id = 'moodFileInput'; smm.fileInput.style.display = 'none';
    stageNode.appendChild(smm.fileInput);
    smm.doneBtn.addEventListener('click', function(){ smm.modal.classList.remove('on'); });
    smm.fileInput.addEventListener('change', onMoodFileChosen);
  }

  function moodsChanged(){
    metaDirty = true;
    refreshMoodBar();
    renderMoodList();
  }

  function uniqueMoodId(list, label){
    var base = slugify(label).slice(0, 24) || 'mood';
    var id = base, n = 1;
    while(list.some(function(m){ return m.id === id; })) id = base + '-' + (++n);
    return id;
  }

  function addMood(){
    var proj = currentProjectId ? findProject(currentProjectId) : null;
    if(!proj) return;
    if(!proj.moods) proj.moods = [];
    if(proj.moods.length >= MOOD_MAX){ mdm.error.textContent = 'Maksimal ' + MOOD_MAX + ' mood per proyek.'; return; }
    mdm.error.textContent = '';
    if(!proj.moods.length) proj.moods.push({ id: 'utama', label: 'Utama', icon: '☀️' });
    var used = proj.moods.map(function(m){ return m.label.toLowerCase(); });
    var preset = null;
    for(var i = 0; i < MOOD_PRESETS.length; i++){ if(used.indexOf(MOOD_PRESETS[i][1].toLowerCase()) === -1){ preset = MOOD_PRESETS[i]; break; } }
    if(!preset) preset = ['🌓', 'Mood ' + (proj.moods.length + 1)];
    proj.moods.push({ id: uniqueMoodId(proj.moods, preset[1]), label: preset[1], icon: preset[0] });
    moodsChanged();
  }

  function deleteMood(m){
    if(!confirm('Hapus mood "' + m.label + '"?\n\nFoto dan overlay mood ini di semua ruangan proyek ikut dihapus dari daftar. File-nya baru dihapus dari GitHub saat Anda menekan "Simpan ke GitHub".')) return;
    var ms = currentMoods(), i = ms.indexOf(m);
    if(i <= 0) return;
    ms.splice(i, 1);
    scenes.forEach(function(s){
      if(s.moods && s.moods[m.id]) delete s.moods[m.id];
      (s.materialZones || []).forEach(function(z){
        z.options.forEach(function(o){ if(o.moods && o.moods[m.id]) delete o.moods[m.id]; });
      });
    });
    if(currentMood === m.id){ currentMood = null; moodToken++; applyMoodToActiveScene(); }
    moodsChanged();
  }

  function moveMood(i, dir){
    var ms = currentMoods(), j = i + dir;
    if(i < 1 || j < 1 || j >= ms.length) return;       // mood utama tidak ikut digeser
    var t = ms[i]; ms[i] = ms[j]; ms[j] = t;
    moodsChanged();
  }

  function renderMoodList(){
    mdm.list.innerHTML = '';
    var ms = currentMoods();
    if(!ms.length) mdm.list.appendChild(mk('div', 'sm-note', 'Belum ada mood. Klik "+ Tambah Mood" untuk memulai — mood utama dibuat otomatis dari foto yang sekarang.'));
    ms.forEach(function(m, i){
      var row = mk('div', 'plan-row');
      var icon = mk('input'); icon.type = 'text'; icon.maxLength = 4; icon.value = m.icon; icon.className = 'mood-icon-input';
      icon.addEventListener('change', function(){
        var v = Array.from(icon.value.trim()).slice(0, 3).join('');
        if(!v){ icon.value = m.icon; return; }
        m.icon = v; moodsChanged();
      });
      var label = mk('input'); label.type = 'text'; label.maxLength = 24; label.value = m.label;
      label.addEventListener('change', function(){
        var v = label.value.trim().slice(0, 24);
        if(!v){ label.value = m.label; return; }
        m.label = v; moodsChanged();
      });
      function btn(text, title, fn){
        var b = mk('button', 'plan-btn wide', text); b.type = 'button'; b.title = title; b.addEventListener('click', fn); return b;
      }
      row.appendChild(icon); row.appendChild(label);
      if(i === 0) row.appendChild(mk('span', 'mm-status', 'utama'));
      if(i > 1) row.appendChild(btn('↑', 'Geser ke atas', function(){ moveMood(i, -1); }));
      if(i >= 1 && i < ms.length - 1) row.appendChild(btn('↓', 'Geser ke bawah', function(){ moveMood(i, 1); }));
      if(i > 0) row.appendChild(btn('✕', 'Hapus mood ini', function(){ deleteMood(m); }));
      mdm.list.appendChild(row);
    });
  }

  function openMoodsModal(){
    if(!adminOn() || !currentProjectId) return;
    mdm.error.textContent = '';
    renderMoodList();
    mdm.modal.classList.add('on');
  }

  // ---------- admin: foto mood & overlay mood untuk ruangan yang sedang dibuka ----------
  function fileToMedia(file){
    return new Promise(function(resolve, reject){
      if(file.type.indexOf('video/') === 0){
        var objectUrl = URL.createObjectURL(file);
        var video = document.createElement('video');
        video.src = objectUrl;
        video.muted = true; video.loop = true; video.playsInline = true;
        video.setAttribute('playsinline', '');
        video.addEventListener('loadeddata', function onReady(){
          video.removeEventListener('loadeddata', onReady);
          resolve({ type: 'video', img: null, videoEl: video, objectUrl: objectUrl, thumbSrc: capturePosterFrame(video) });
        });
        video.addEventListener('error', function(){ reject(new Error('Video itu tidak bisa dibaca.')); });
        return;
      }
      var reader = new FileReader();
      reader.onerror = function(){ reject(new Error('Gagal membaca gambar.')); };
      reader.onload = function(){
        var im = new Image();
        im.onerror = function(){ reject(new Error('File itu bukan gambar yang valid.')); };
        im.onload = function(){ resolve({ type: 'image', img: fitImageToDeviceLimit(im), videoEl: null, thumbSrc: reader.result }); };
        im.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function onMoodFileChosen(e){
    var file = e.target.files && e.target.files[0];
    smm.fileInput.value = '';
    var op = pendingMoodOp; pendingMoodOp = null;
    if(!file || !op) return;
    if(scenes.indexOf(op.scene) === -1) return;
    smm.error.textContent = 'Memproses…';
    fileToMedia(file).then(function(media){
      var holder = (op.type === 'scene') ? op.scene : op.opt;
      var old = holder.moods && holder.moods[op.moodId];
      if(old && old.media && old.media.objectUrl) URL.revokeObjectURL(old.media.objectUrl);
      holder.moods = holder.moods || {};
      // Mengganti file lama = menimpa path yang sama saat disimpan.
      holder.moods[op.moodId] = { src: old ? old.src : undefined, status: 'ready', media: media, sourceFile: file };
      smm.error.textContent = '';
      renderSpotMoods();
      refreshMoodBar();
      if(scenes[activeSceneIndex] === op.scene && wantedMood() === op.moodId){ moodToken++; applyMoodToActiveScene(); }
    }).catch(function(err){ smm.error.textContent = err.message; });
  }

  function removeSceneMood(scene, moodId){
    var e = scene.moods && scene.moods[moodId];
    if(!e) return;
    if(e.media && e.media.objectUrl) URL.revokeObjectURL(e.media.objectUrl);
    delete scene.moods[moodId];
    renderSpotMoods();
    refreshMoodBar();
    if(scenes[activeSceneIndex] === scene){ moodToken++; applyMoodToActiveScene(); }
  }

  function removeOptMood(scene, opt, moodId){
    var e = opt.moods && opt.moods[moodId];
    if(!e) return;
    if(e.media && e.media.objectUrl) URL.revokeObjectURL(e.media.objectUrl);
    delete opt.moods[moodId];
    renderSpotMoods();
    if(scenes[activeSceneIndex] === scene){ moodToken++; syncZoneOverlays(scene); }
  }

  function renderSpotMoods(){
    var scene = scenes[activeSceneIndex];
    smm.body.innerHTML = '';
    if(!scene) return;
    smm.heading.textContent = 'Mood — ' + scene.name;
    var ms = currentMoods().slice(1);
    function mmBtn(text, title, fn){
      var b = mk('button', 'plan-btn wide', text); b.type = 'button'; b.title = title; b.addEventListener('click', fn); return b;
    }
    smm.body.appendChild(mk('div', 'mm-section', 'Foto 360° ruangan ini'));
    ms.forEach(function(m){
      var e = scene.moods && scene.moods[m.id];
      var row = mk('div', 'mm-row');
      row.appendChild(mk('span', 'mm-label', m.icon + '  ' + m.label));
      row.appendChild(mk('span', 'mm-status', e ? (e.sourceFile ? 'menunggu simpan' : 'tersimpan') : 'belum ada'));
      row.appendChild(mmBtn(e ? 'Ganti' : 'Upload', (e ? 'Ganti' : 'Upload') + ' foto ' + m.label, function(){
        pendingMoodOp = { type: 'scene', scene: scene, moodId: m.id };
        smm.fileInput.click();            // dipanggil langsung dari klik, tanpa prompt() di antaranya
      }));
      if(e) row.appendChild(mmBtn('✕', 'Hapus foto ' + m.label, function(){ removeSceneMood(scene, m.id); }));
      smm.body.appendChild(row);
    });
    var zones = (scene.materialZones || []).filter(function(z){ return z.options.length > 1; });
    if(zones.length){
      smm.body.appendChild(mk('div', 'mm-section', 'Overlay material per mood'));
      zones.forEach(function(z){
        z.options.forEach(function(o, oi){
          if(oi === 0) return;
          var row = mk('div', 'mm-row');
          row.appendChild(mk('span', 'mm-label', z.label + ' › ' + o.label));
          ms.forEach(function(m){
            var e = o.moods && o.moods[m.id];
            var cell = mk('span', 'mm-cell');
            cell.appendChild(mmBtn(m.icon + (e ? ' ✓' : ' +'), (e ? 'Ganti' : 'Upload') + ' overlay ' + m.label, function(){
              pendingMoodOp = { type: 'opt', scene: scene, opt: o, moodId: m.id };
              smm.fileInput.click();
            }));
            if(e) cell.appendChild(mmBtn('✕', 'Hapus overlay ' + m.label, function(){ removeOptMood(scene, o, m.id); }));
            row.appendChild(cell);
          });
          smm.body.appendChild(row);
        });
      });
    }
  }

  function openSpotMoodsModal(){
    if(!adminOn() || !currentProjectId) return;
    if(currentMoods().length < 2){ alert('Tambahkan mood dulu lewat menu Edit › Kelola Mood.'); return; }
    if(!scenes[activeSceneIndex]){ alert('Buka salah satu ruangan dulu.'); return; }
    smm.error.textContent = '';
    renderSpotMoods();
    smm.modal.classList.add('on');
  }

  // ======================================================================
  // UI LEBIH CLEAN
  //  1. Tombol-tombol edit admin dikumpulkan dalam satu menu "✎ Edit"
  //  2. Panel daftar ruangan bisa dilipat jadi satu tombol kecil
  //  3. UI memudar sendiri saat tidak dipakai, muncul lagi saat disentuh/digerakkan
  // ======================================================================
  var editMenuEl = null, editMenuBtnEl = null, panelToggleEl = null;
  var panelCollapsed = false;
  var UI_IDLE_MS = 3500;
  var uiIdleTimer = null, uiHoverCount = 0, lastWakeT = 0;

  // ---------- panel ruangan yang bisa dilipat ----------
  function isMobileLayout(){ return window.innerWidth < 760; }

  function readPanelPref(){
    try{
      var v = localStorage.getItem('tour360PanelCollapsed');
      if(v === '1') return true;
      if(v === '0') return false;
    } catch(e){}
    return isMobileLayout();      // di HP default-nya terlipat; di layar lebar terbuka
  }

  function setPanelCollapsed(c, remember){
    panelCollapsed = !!c;
    stageNode.classList.toggle('panel-collapsed', panelCollapsed);
    if(remember){ try{ localStorage.setItem('tour360PanelCollapsed', panelCollapsed ? '1' : '0'); } catch(e){} }
    updatePanelToggle();
  }

  function updatePanelToggle(){
    if(!panelToggleEl) return;
    var s = scenes[activeSceneIndex];
    panelToggleEl.textContent = (panelCollapsed ? '☰' : '‹') + '  ' + (s ? s.name : 'Ruangan');
    panelToggleEl.title = panelCollapsed ? 'Tampilkan daftar ruangan' : 'Sembunyikan daftar ruangan';
  }

  function createPanelToggle(){
    panelToggleEl = mk('button', 'btn'); panelToggleEl.id = 'panelToggleBtn'; panelToggleEl.type = 'button';
    panelToggleEl.addEventListener('click', function(){ setPanelCollapsed(!panelCollapsed, true); });
    stageNode.appendChild(panelToggleEl);
    setPanelCollapsed(readPanelPref(), false);
  }

  // ---------- menu Edit (admin) ----------
  function closeEditMenu(){
    if(editMenuEl) editMenuEl.classList.remove('on');
    if(editMenuBtnEl) editMenuBtnEl.classList.remove('open');
  }

  function refreshEditBtn(){
    if(!editMenuBtnEl) return;
    var active = !!(editMode || zoneEditMode || planState.placing);
    editMenuBtnEl.classList.toggle('active', active);
  }

  function createEditMenu(){
    editMenuBtnEl = mk('button', 'btn', '✎ Edit'); editMenuBtnEl.id = 'editMenuBtn'; editMenuBtnEl.type = 'button';
    editMenuBtnEl.title = 'Alat edit (admin)';
    editMenuEl = mk('div'); editMenuEl.id = 'editMenu';

    var moodsBtn = mk('button', 'btn', '🌗 Kelola Mood'); moodsBtn.id = 'moodsBtn'; moodsBtn.type = 'button';
    var spotMoodsBtn = mk('button', 'btn', '🖼 Mood Ruangan Ini'); spotMoodsBtn.id = 'spotMoodsBtn'; spotMoodsBtn.type = 'button';
    moodsBtn.addEventListener('click', openMoodsModal);
    spotMoodsBtn.addEventListener('click', openSpotMoodsModal);

    // Tombol-tombol lama dipindahkan (bukan dibuat ulang), jadi semua pengaturannya tetap berfungsi.
    ['loadBtn', 'hotspotBtn', 'zoneBtn'].forEach(function(id){
      var b = document.getElementById(id);
      if(b) editMenuEl.appendChild(b);
    });
    editMenuEl.appendChild(moodsBtn);
    editMenuEl.appendChild(spotMoodsBtn);
    var ex = document.getElementById('exportBtn');
    if(ex) editMenuEl.appendChild(ex);
    stageNode.appendChild(editMenuEl);

    var left = document.getElementById('left-controls');
    if(left) left.insertBefore(editMenuBtnEl, left.children[0] || null);
    else stageNode.appendChild(editMenuBtnEl);

    editMenuBtnEl.addEventListener('click', function(){
      var open = !editMenuEl.classList.contains('on');
      editMenuEl.classList.toggle('on', open);
      editMenuBtnEl.classList.toggle('open', open);
    });
    // Memilih sebuah alat menutup menu; status (mode edit aktif) tampil di tombol Edit.
    editMenuEl.addEventListener('click', function(){
      closeEditMenu();
      setTimeout(refreshEditBtn, 0);
    });
    document.addEventListener('pointerdown', function(e){
      if(!editMenuEl.classList.contains('on')) return;
      if(editMenuEl.contains(e.target) || editMenuBtnEl.contains(e.target)) return;
      closeEditMenu();
    });
  }

  // ---------- UI memudar saat diam ----------
  function anyModalOpen(){
    var list = [pm.modal, sm.modal, pl.modal, mdm.modal, smm.modal,
      document.getElementById('adminLoginModal'), document.getElementById('saveProgressModal'),
      document.getElementById('exportModal'), zonePopup];
    return list.some(function(m){ return m && m.classList.contains('on'); });
  }

  function isUiBusy(){
    if(!currentProjectId) return true;                       // halaman daftar proyek: tidak memudar
    if(dragging || uiHoverCount > 0) return true;            // sedang digeser / kursor di atas UI
    if(!loadingHidden || saving || moodLoadingCount > 0) return true;
    if(editMode || zoneEditMode || planState.placing) return true;
    if(editMenuEl && editMenuEl.classList.contains('on')) return true;
    return anyModalOpen();
  }

  function wakeUI(){
    stageNode.classList.remove('ui-idle');
    clearTimeout(uiIdleTimer);
    uiIdleTimer = setTimeout(uiIdleTick, UI_IDLE_MS);
    lastWakeT = nowMs();
  }

  function uiIdleTick(){
    if(isUiBusy()){ wakeUI(); return; }                      // masih dipakai: tunda
    stageNode.classList.add('ui-idle');
  }

  function trackHover(el){
    if(!el) return;
    el.addEventListener('pointerenter', function(){ uiHoverCount++; });
    el.addEventListener('pointerleave', function(){ uiHoverCount = Math.max(0, uiHoverCount - 1); wakeUI(); });
  }

  function initIdleFade(){
    var onActivity = function(){
      // pointermove sangat sering: cukup perbarui timer kalau sudah lewat sebentar atau UI sedang tersembunyi
      if(stageNode.classList.contains('ui-idle') || nowMs() - lastWakeT > 300) wakeUI();
    };
    stageNode.addEventListener('pointerdown', wakeUI);
    stageNode.addEventListener('pointermove', onActivity);
    stageNode.addEventListener('wheel', wakeUI);
    document.addEventListener('keydown', wakeUI);
    ['controls', 'scenePanel', 'planWidget', 'moodBar', 'editMenu'].forEach(function(id){ trackHover(document.getElementById(id)); });
    wakeUI();
  }

  // ---------- Halaman daftar proyek ----------
  function createProjectsUI(){
    var brandEl = document.getElementById('loadingBrand');
    var brandText = (brandEl && brandEl.textContent) || 'AREA 55 STUDIO VR INTERACTIVE';

    projectsPageEl = mk('div'); projectsPageEl.id = 'projectsPage';
    var header = mk('div', 'projects-header');
    header.appendChild(mk('div', 'projects-brand', brandText));
    header.appendChild(mk('div', 'projects-subtitle', 'Pilih proyek untuk melihat tur 360°'));
    projectsAdminBarEl = mk('div'); projectsAdminBarEl.id = 'projectsAdminBar';
    var landingSave = mk('button', 'btn', 'Simpan ke GitHub'); landingSave.id = 'landingSaveBtn';
    landingSave.addEventListener('click', saveEverythingToGithub);
    projectsAdminBarEl.appendChild(landingSave);
    header.appendChild(projectsAdminBarEl);
    projectsGridEl = mk('div'); projectsGridEl.id = 'projectsGrid';
    projectsEmptyEl = mk('div', '', 'Belum ada proyek.'); projectsEmptyEl.id = 'projectsEmpty';
    projectsPageEl.appendChild(header);
    projectsPageEl.appendChild(projectsGridEl);
    projectsPageEl.appendChild(projectsEmptyEl);
    stageNode.appendChild(projectsPageEl);

    backBtnEl = mk('button', 'btn', '← Semua Proyek'); backBtnEl.id = 'backBtn';
    backBtnEl.addEventListener('click', leaveProjectInteractive);
    stageNode.appendChild(backBtnEl);

    createSpotModal();
    createPlanUI();
    createPlanModal();
    createMoodUI();
    createMoodModals();
    createEditMenu();
    createPanelToggle();
    initIdleFade();

    // Modal tambah/ubah proyek
    pm.modal = mk('div'); pm.modal.id = 'projectModal';
    pm.form = mk('form'); pm.form.id = 'projectModalBox';
    pm.heading = mk('h3', '', 'Proyek Baru');
    pm.titleInput = mk('input'); pm.titleInput.type = 'text'; pm.titleInput.maxLength = 60;
    pm.titleInput.id = 'projectTitleInput';
    pm.titleInput.placeholder = 'Judul proyek';
    var thumbRow = mk('div', 'pm-thumbrow');
    pm.preview = mk('div', 'pm-preview');
    var thumbSide = mk('div', 'pm-thumbside');
    pm.status = mk('div', 'pm-status');
    var thumbBtns = mk('div', 'pm-thumbbtns');
    pm.pickBtn = mk('button', 'btn', 'Pilih gambar…'); pm.pickBtn.type = 'button';
    pm.autoBtn = mk('button', 'btn', 'Otomatis'); pm.autoBtn.type = 'button';
    thumbBtns.appendChild(pm.pickBtn); thumbBtns.appendChild(pm.autoBtn);
    thumbSide.appendChild(pm.status); thumbSide.appendChild(thumbBtns);
    thumbRow.appendChild(pm.preview); thumbRow.appendChild(thumbSide);
    pm.error = mk('div'); pm.error.id = 'projectModalError';
    var actions = mk('div'); actions.id = 'projectModalActions';
    pm.cancelBtn = mk('button', 'btn', 'Batal'); pm.cancelBtn.type = 'button';
    pm.saveBtn = mk('button', 'btn', 'Simpan'); pm.saveBtn.type = 'submit';
    actions.appendChild(pm.cancelBtn); actions.appendChild(pm.saveBtn);
    pm.form.appendChild(pm.heading); pm.form.appendChild(pm.titleInput);
    pm.form.appendChild(thumbRow); pm.form.appendChild(pm.error); pm.form.appendChild(actions);
    pm.modal.appendChild(pm.form);
    stageNode.appendChild(pm.modal);

    thumbFileInput = mk('input'); thumbFileInput.type = 'file'; thumbFileInput.accept = 'image/*';
    thumbFileInput.style.display = 'none';
    stageNode.appendChild(thumbFileInput);

    // Tombol memanggil .click() LANGSUNG dari klik (tanpa prompt() di antaranya)
    // supaya jendela pilih file tidak diblokir browser.
    pm.pickBtn.addEventListener('click', function(){ thumbFileInput.click(); });
    thumbFileInput.addEventListener('change', function(e){
      var file = e.target.files && e.target.files[0];
      thumbFileInput.value = '';
      if(!file || !projectDraft) return;
      pm.error.textContent = 'Memproses gambar…';
      processCustomThumb(file).then(function(res){
        projectDraft.blob = res.blob; projectDraft.preview = res.preview; projectDraft.thumbAuto = false;
        pm.error.textContent = '';
        refreshProjectModalThumb();
      }).catch(function(err){ pm.error.textContent = err.message; });
    });
    pm.autoBtn.addEventListener('click', function(){
      projectDraft.thumbAuto = true; projectDraft.blob = null; projectDraft.preview = '';
      refreshProjectModalThumb();
    });
    pm.cancelBtn.addEventListener('click', closeProjectModal);
    pm.form.addEventListener('submit', function(e){ e.preventDefault(); submitProjectModal(); });

    stageNode.classList.add('landing');
  }

  function refreshProjectModalThumb(){
    pm.preview.innerHTML = '';
    if(projectDraft.preview){
      var img = mk('img'); img.alt = ''; img.src = projectDraft.preview;
      pm.preview.appendChild(img);
    } else {
      pm.preview.appendChild(mk('span', 'project-initial', initialOf(pm.titleInput.value)));
    }
    pm.status.textContent = projectDraft.thumbAuto ? 'Otomatis dari foto spot pertama' : 'Gambar kustom';
    pm.autoBtn.style.display = projectDraft.thumbAuto ? 'none' : '';
  }

  function openProjectModal(p){
    projectDraft = {
      project: p || null,
      thumbAuto: p ? p.thumbAuto !== false : true,
      blob: null,
      preview: p ? thumbUrl(p) : ''
    };
    pm.heading.textContent = p ? 'Ubah Proyek' : 'Proyek Baru';
    pm.titleInput.value = p ? p.title : '';
    pm.error.textContent = '';
    refreshProjectModalThumb();
    pm.modal.classList.add('on');
    pm.titleInput.focus();
  }

  function closeProjectModal(){
    pm.modal.classList.remove('on');
    projectDraft = null;
  }

  function submitProjectModal(){
    var title = pm.titleInput.value.trim();
    if(!title){ pm.error.textContent = 'Judul proyek wajib diisi.'; return; }
    var d = projectDraft, p = d.project;
    if(!p){
      p = { id: uniqueProjectId(title), title: title, thumbAuto: true, scenes: [] };
      projectsData.projects.push(p);
    }
    p.title = title;
    if(d.blob){
      p._thumbBlob = d.blob; p._thumbPreview = d.preview;
      p.thumbAuto = false; p.thumbFrom = undefined;
    } else if(d.thumbAuto){
      if(p.thumbAuto === false){
        p.thumbAuto = true; p._thumbBlob = null; p._thumbPreview = null; p.thumbFrom = undefined;
      }
    } else {
      p.thumbAuto = false;
    }
    metaDirty = true;
    closeProjectModal();
    renderProjectsPage();
    if(p.id === currentProjectId) updateBackBtn();
  }

  function renderProjectsPage(){
    if(!projectsGridEl) return;
    var admin = MODE_EDITOR && isAdminLoggedIn();
    projectsGridEl.innerHTML = '';

    projectsData.projects.forEach(function(p, i){
      var card = mk('div', 'project-card');
      card.tabIndex = 0;
      card.setAttribute('role', 'button');
      var thumb = mk('div', 'project-thumb');
      function showInitial(){
        thumb.className = 'project-thumb no-img';
        thumb.innerHTML = '';
        thumb.appendChild(mk('span', 'project-initial', initialOf(p.title)));
      }
      var url = thumbUrl(p);
      if(url){
        var img = mk('img'); img.alt = ''; img.loading = 'lazy'; img.src = url;
        img.addEventListener('error', showInitial);
        thumb.appendChild(img);
      } else {
        showInitial();
      }
      card.appendChild(thumb);
      card.appendChild(mk('div', 'project-title', p.title));

      if(admin){
        var actions = mk('div', 'project-actions');
        [
          ['◀', 'Geser ke kiri', i > 0, function(){ moveProject(i, -1); }],
          ['▶', 'Geser ke kanan', i < projectsData.projects.length - 1, function(){ moveProject(i, 1); }],
          ['✎', 'Ubah judul & thumbnail', true, function(){ openProjectModal(p); }],
          ['✕', 'Hapus proyek', true, function(){ deleteProject(p); }]
        ].forEach(function(def){
          if(!def[2]) return;
          var b = mk('button', 'proj-act', def[0]);
          b.type = 'button'; b.title = def[1];
          b.addEventListener('click', function(ev){ ev.stopPropagation(); def[3](); });
          actions.appendChild(b);
        });
        card.appendChild(actions);
      }

      card.addEventListener('click', function(){ openProject(p.id); });
      card.addEventListener('keydown', function(ev){
        if(ev.key === 'Enter' || ev.key === ' '){ ev.preventDefault(); openProject(p.id); }
      });
      projectsGridEl.appendChild(card);
    });

    if(admin){
      var addCard = mk('div', 'project-card add-card', '+ Tambah Proyek');
      addCard.tabIndex = 0; addCard.setAttribute('role', 'button');
      addCard.addEventListener('click', function(){ openProjectModal(null); });
      projectsGridEl.appendChild(addCard);
    }
    projectsEmptyEl.style.display = (!projectsData.projects.length && !admin) ? '' : 'none';
    projectsAdminBarEl.style.display = admin ? 'flex' : 'none';
  }

  function moveProject(i, dir){
    var j = i + dir, list = projectsData.projects;
    if(j < 0 || j >= list.length) return;
    var tmp = list[i]; list[i] = list[j]; list[j] = tmp;
    metaDirty = true;
    renderProjectsPage();
  }

  function deleteProject(p){
    if(!confirm('Hapus proyek "' + p.title + '"?\n\nSemua spot di dalamnya ikut dihapus dari daftar. File fotonya baru benar-benar dihapus dari GitHub saat Anda menekan "Simpan ke GitHub".')) return;
    var idx = projectsData.projects.indexOf(p);
    if(idx !== -1) projectsData.projects.splice(idx, 1);
    metaDirty = true;
    renderProjectsPage();
  }

  function updateBackBtn(){
    if(!backBtnEl) return;
    var p = currentProjectId ? findProject(currentProjectId) : null;
    backBtnEl.textContent = '← Semua Proyek' + (p ? '  ·  ' + p.title : '');
  }

  // ---------- Membuka / menutup proyek ----------
  function resetViewerState(){
    projectLoadToken++;
    clearTimeout(loadingHideTimer); clearTimeout(loadingFailsafeTimer);
    transition = null;
    disableGyro();
    autoRotate = false;
    if(autoBtn) autoBtn.classList.remove('active');
    editMode = false;
    hotspotBtn.classList.remove('active'); editBanner.classList.remove('on');
    zoneEditMode = false;
    zoneBtn.classList.remove('active'); zoneEditBanner.classList.remove('on');
    canvas.classList.remove('edit-mode');
    closeZonePopup();
    playFallbackBtn.classList.remove('on');

    scenes.forEach(function(s){
      if(s.videoEl){ try{ s.videoEl.pause(); }catch(e){} }
      if(s.objectUrl) URL.revokeObjectURL(s.objectUrl);
      (s.materialZones || []).forEach(function(z){
        var k = zoneStateKey(s, z.id);
        if(zoneLayerState[k]){ gl.deleteTexture(zoneLayerState[k].glTex); delete zoneLayerState[k]; }
        z.options.forEach(function(o){
          if(o.videoEl){ try{ o.videoEl.pause(); }catch(e){} }
          if(o.objectUrl) URL.revokeObjectURL(o.objectUrl);
        });
      });
    });
    scenes.length = 0;
    activeSceneIndex = -1;
    activeVideoEl = null;
    uploadTexture(buildPlaceholderTexture());
    scenePanel.innerHTML = '';
    hotspotLayer.innerHTML = '';
    materialZoneLayer.innerHTML = '';
    yaw = 0; pitch = 0; fov = 90;
    yawT = 0; pitchT = 0; velYaw = 0; velPitch = 0; accYaw = 0; accPitch = 0;
    viewAnimating = false; dragging = false; lastViewT = null;
    updateFovReadout();
    projectSnapshot = null;
    sceneLoadedCount = 0;
    planState.placing = false; planState.lastActive = null; planState.floorId = null; planState.lastCone = null;
    if(pw.root) pw.root.style.display = 'none';
    currentMood = null; moodToken++; moodLoadingCount = 0; shownMedia = null; sceneSwitchToken++;
  }

  function openProject(id, fromRoute){
    var p = findProject(id);
    if(!p){ return; }
    resetViewerState();
    currentProjectId = id;
    stageNode.classList.remove('landing');
    updateBackBtn();
    SCENE_MANIFEST = p.scenes.slice();
    var token = projectLoadToken;

    if(!SCENE_MANIFEST.length){
      hintEl.classList.remove('hidden');
      hintEl.textContent = (MODE_EDITOR && isAdminLoggedIn())
        ? 'Proyek ini masih kosong. Klik "+ Tambah Spot" untuk menambahkan foto 360°.'
        : 'Proyek ini belum memiliki spot.';
      showLoadingScreen('Membuka proyek…');
      hideLoadingScreen();
      projectSnapshot = signature();
    } else {
      hintEl.textContent = 'Seret untuk melihat sekeliling · Scroll atau cubit untuk zoom';
      showLoadingScreen('Memuat "' + (SCENE_MANIFEST[0].name || 'proyek') + '"…');
      updateLoadingUI();
      loadingFailsafeTimer = setTimeout(hideLoadingScreen, 25000);
      preloadManifest(token);
    }
    if(!fromRoute && location.hash !== '#/' + id) location.hash = '#/' + id;
    refreshPlan();
    refreshMoodBar();
    wakeUI();
  }

  function closeProject(fromRoute){
    resetViewerState();
    currentProjectId = null;
    SCENE_MANIFEST = [];
    stageNode.classList.add('landing');
    hideLoadingScreen();
    if(!fromRoute && location.hash) history.pushState(null, '', location.pathname + location.search);
    renderProjectsPage();
    refreshPlan();
    refreshMoodBar();
    wakeUI();
  }

  function leaveProjectInteractive(){
    if(hasUnsavedChanges() && !confirm('Ada perubahan yang BELUM disimpan di proyek ini. Keluar tanpa menyimpan?')) return;
    closeProject(false);
  }

  function routeToHash(id){
    if(id && findProject(id)){ openProject(id, true); return; }
    if(currentProjectId) closeProject(true);
    if(id) history.replaceState(null, '', location.pathname + location.search);
  }

  window.addEventListener('hashchange', function(){
    var m = /^#\/([A-Za-z0-9_-]+)$/.exec(location.hash || '');
    var id = m ? m[1] : null;
    if(id === currentProjectId) return;
    if(currentProjectId && hasUnsavedChanges() &&
       !confirm('Ada perubahan yang BELUM disimpan di proyek ini. Tinggalkan tanpa menyimpan?')){
      location.hash = '#/' + currentProjectId;
      return;
    }
    routeToHash(id);
  });

  window.addEventListener('beforeunload', function(e){
    if(hasUnsavedChanges()){ e.preventDefault(); e.returnValue = ''; return ''; }
  });

  function loadManifestAndRoute(){
    fetch('manifest.json', { cache: 'no-store' })
      .then(function(res){ if(!res.ok) throw new Error('manifest.json tidak ditemukan'); return res.json(); })
      .catch(function(){ return null; })
      .then(function(data){
        projectsData.projects = normalizeManifest(data);
        savedFiles = collectFileRefs(projectsData.projects);
        var m = /^#\/([A-Za-z0-9_-]+)$/.exec(location.hash || '');
        if(m && findProject(m[1])){
          openProject(m[1], true);
        } else {
          hideLoadingScreen();
          renderProjectsPage();
          if(location.hash) history.replaceState(null, '', location.pathname + location.search);
        }
      });
  }

  // ---------- Simpan ke GitHub ----------
  function saveEverythingToGithub(){
    if(saving) return;
    if(!isAdminLoggedIn()){
      alert('Silakan login admin dulu (tombol 🔑).');
      return;
    }
    if(currentProjectId && sceneLoadedCount < SCENE_MANIFEST.length){
      alert('Spot proyek ini masih dimuat. Tunggu sampai selesai, lalu simpan lagi.');
      return;
    }
    if(currentProjectId){
      var fromManifest = scenes.filter(function(s){ return s._order !== undefined; }).length;
      var failedCount = SCENE_MANIFEST.length - fromManifest;
      if(failedCount > 0 && !confirm(failedCount + ' spot di proyek ini gagal dimuat (file fotonya tidak ditemukan?) dan akan DIHAPUS dari daftar jika Anda menyimpan. Lanjutkan?')) return;
    }

    var preOrphans = computeOrphans(savedFiles, collectFileRefs(buildProjectsManifest().projects));
    if(preOrphans.length){
      var names = preOrphans.slice(0, 6).join('\n') + (preOrphans.length > 6 ? '\n…dan ' + (preOrphans.length - 6) + ' file lain' : '');
      if(!confirm('Penyimpanan ini juga akan MENGHAPUS ' + preOrphans.length + ' file yang tidak dipakai lagi dari GitHub:\n\n' + names + '\n\n(File masih bisa dipulihkan lewat riwayat commit GitHub.) Lanjutkan?')) return;
    }

    var used = refsExcludingPending();
    var step = 0;
    var tasks = [];
    var finalRefs = null;
    var deleteSummary = { deleted: 0, failed: [] };

    function setProgress(text){ saveProgressText.textContent = '(' + step + '/' + tasks.length + ') ' + text; }

    collectPendingUploads().forEach(function(job){
      tasks.push(function(){
        var path = job.makePath(used);
        setProgress('Mengupload ' + path + '…');
        return fileToBase64(job.sourceFile).then(function(b64){
          return githubPutFile(path, b64, 'Upload ' + path + ' lewat panel admin');
        }).then(function(){ job.apply(path); });
      });
    });

    tasks.push(function(){
      var chain = Promise.resolve();
      projectsData.projects.forEach(function(p){
        (p.plans || []).forEach(function(f){
          if(!f._blob) return;
          chain = chain.then(function(){
            var path = 'images/' + (p.id + '-denah-' + f.id).slice(0, 90) + '.jpg';
            setProgress('Mengupload denah "' + f.label + '"…');
            return fileToBase64(f._blob).then(function(b64){
              return githubPutFile(path, b64, 'Denah ' + p.title + ' - ' + f.label + ' lewat panel admin');
            }).then(function(){ f.src = path; f.v = Date.now(); f._blob = null; f._preview = null; });
          });
        });
      });
      return chain;
    });

    tasks.push(function(){
      var chain = Promise.resolve();
      projectsData.projects.forEach(function(p){
        chain = chain.then(function(){
          var path = 'images/' + p.id + '-thumb.jpg';
          if(p._thumbBlob){
            setProgress('Mengupload thumbnail "' + p.title + '"…');
            return uploadThumb(p, p._thumbBlob, path, undefined);
          }
          if(p.thumbAuto === false) return null;
          return autoThumbFor(p).then(function(res){
            if(!res) return null;
            setProgress('Membuat thumbnail "' + p.title + '"…');
            return uploadThumb(p, res.blob, path, res.from);
          });
        });
      });
      return chain;
    });

    tasks.push(function(){
      setProgress('Menyimpan manifest.json…');
      var manifest = buildProjectsManifest();
      var json = JSON.stringify(manifest, null, 2);
      return fileToBase64(new Blob([json], { type: 'application/json' }))
        .then(function(b64){ return githubPutFile('manifest.json', b64, 'Update manifest tur 360 lewat panel admin'); })
        .then(function(){
          manifest.projects.forEach(function(mp){
            var p = findProject(mp.id);
            if(p && p.id === currentProjectId) p.scenes = mp.scenes;
          });
          finalRefs = collectFileRefs(manifest.projects);
          metaDirty = false;
          if(currentProjectId) projectSnapshot = signature();
        });
    });

    tasks.push(function(){
      var orphans = computeOrphans(savedFiles, finalRefs);
      var chain = Promise.resolve();
      orphans.forEach(function(path, i){
        chain = chain.then(function(){
          setProgress('Menghapus file tidak terpakai ' + (i + 1) + '/' + orphans.length + '…');
          return adminFetch('/file?path=' + encodeURIComponent(path), { method: 'DELETE' })
            .then(function(){ deleteSummary.deleted++; })
            .catch(function(){ deleteSummary.failed.push(path); });
        });
      });
      return chain.then(function(){
        savedFiles = new Set(finalRefs);
        deleteSummary.failed.forEach(function(p){ savedFiles.add(p); }); // dicoba lagi di penyimpanan berikutnya
      });
    });

    saving = true;
    saveProgressCloseBtn.style.display = 'none';
    saveProgressText.textContent = 'Menyiapkan…';
    saveProgressModal.classList.add('on');

    var chain = Promise.resolve();
    tasks.forEach(function(t, i){ chain = chain.then(function(){ step = i + 1; return t(); }); });
    chain.then(function(){
      saving = false;
      var msg = 'Selesai! Situs akan menampilkan perubahan dalam 1-2 menit.';
      if(deleteSummary.deleted) msg += ' ' + deleteSummary.deleted + ' file tidak terpakai dihapus.';
      if(deleteSummary.failed.length) msg += ' ' + deleteSummary.failed.length + ' file gagal dihapus (akan dicoba lagi di penyimpanan berikutnya).';
      saveProgressText.textContent = msg;
      saveProgressCloseBtn.style.display = '';
      if(currentProjectId) renderScenePanel();
      renderProjectsPage();
    }).catch(function(err){
      saving = false;
      saveProgressText.textContent = 'Gagal: ' + err.message;
      saveProgressCloseBtn.style.display = '';
    });
  }

  if(saveGithubBtn) saveGithubBtn.addEventListener('click', saveEverythingToGithub);
  if(saveProgressCloseBtn) saveProgressCloseBtn.addEventListener('click', function(){ saveProgressModal.classList.remove('on'); });

  loadAdminSession();
  applyAdminUI();

  // ---------- Loading screen ----------
  // Only waits for the FIRST scene's default photo/video — everything else
  // (material combinations, additional spots) keeps loading quietly in the
  // background afterward, so visitors aren't stuck waiting on a large batch.
  var loadingScreenEl = document.getElementById('loadingScreen');
  var loadingBarFill = document.getElementById('loadingBarFill');
  var loadingPercentEl = document.getElementById('loadingPercent');
  var loadingSubEl = document.getElementById('loadingSub');
  var loadingHidden = false;
  var sceneLoadedCount = 0;

  function updateLoadingUI(){
    var total = SCENE_MANIFEST.length || 1;
    var pct = Math.min(100, Math.round((sceneLoadedCount / total) * 100));
    loadingBarFill.style.width = pct + '%';
    loadingPercentEl.textContent = pct + '%';
  }

  var loadingHideTimer = null, loadingFailsafeTimer = null;

  function showLoadingScreen(sub){
    loadingHidden = false;
    sceneLoadedCount = 0;
    clearTimeout(loadingHideTimer); clearTimeout(loadingFailsafeTimer);
    loadingScreenEl.style.display = '';
    loadingScreenEl.classList.remove('done');
    loadingBarFill.style.width = '0%';
    loadingPercentEl.textContent = '0%';
    loadingSubEl.textContent = sub || 'Memuat…';
  }

  function hideLoadingScreen(){
    if(loadingHidden) return;
    loadingHidden = true;
    clearTimeout(loadingFailsafeTimer);
    loadingBarFill.style.width = '100%';
    loadingPercentEl.textContent = '100%';
    loadingSubEl.textContent = 'Menyiapkan tampilan…';
    loadingScreenEl.classList.add('done');
    loadingHideTimer = setTimeout(function(){ loadingScreenEl.style.display = 'none'; }, 550);
  }

  // manifest.json dimuat oleh loadManifestAndRoute() (di bagian proyek);
  // foto/video sebuah proyek baru dimuat saat proyek itu dibuka.

  // ---------- Preload fixed manifest (auto scenes for every visitor) ----------
  var VIDEO_EXT = /\.(mp4|webm|ogv|mov)(\?.*)?$/i;

  // Generic loader: fetches an image or video from a URL and returns a media descriptor via callback.
  function loadMediaEntry(src, label, cb, onError){
    if(VIDEO_EXT.test(src)){
      var video = document.createElement('video');
      video.muted = true;
      video.loop = true;
      video.playsInline = true;
      video.setAttribute('playsinline', '');
      video.preload = 'auto';
      video.addEventListener('loadeddata', function onReady(){
        video.removeEventListener('loadeddata', onReady);
        cb({ label: label, thumbSrc: capturePosterFrame(video), type: 'video', img: null, videoEl: video, src: src });
      });
      video.addEventListener('error', function(){
        console.warn('Gagal memuat media:', src);
        if(onError) onError();
      });
      video.src = src;
    } else {
      var img = new Image();
      img.onload = function(){
        cb({ label: label, thumbSrc: src, type: 'image', img: fitImageToDeviceLimit(img), videoEl: null, src: src });
      };
      img.onerror = function(){
        console.warn('Gagal memuat media:', src);
        if(onError) onError();
      };
      img.src = src;
    }
  }

  function preloadManifest(token){
    if(!SCENE_MANIFEST.length) return;

    function loadEntryAsScene(entry, idx){
      var isFirst = (idx === 0);
      // The first scene gets the network to itself so it shows up as fast as
      // possible; only once it's settled do the remaining spots start loading.
      function loadRest(){
        if(isFirst){
          for(var i = 1; i < SCENE_MANIFEST.length; i++) loadEntryAsScene(SCENE_MANIFEST[i], i);
        }
      }

      loadMediaEntry(entry.src, 'Default', function(media){
        if(token !== projectLoadToken) return; // proyek sudah ditutup/diganti
        var scene = {
          name: entry.name,
          thumbSrc: media.thumbSrc, img: media.img, videoEl: media.videoEl,
          src: media.src, type: media.type,
          plan: normalizeScenePlan(entry.plan),
          moods: toMoodStates(normalizeMoodMap(entry.moods)),
          hotspots: (entry.hotspots || []).map(function(h){ return { lat: h.lat, lon: h.lon, target: h.target }; }) // salinan, bukan objek bersama data mentah
        };
        insertSceneOrdered(scene, idx);
        initSceneMaterials(scene);

        // Material zones (layered): each zone's first option is "Default"
        // (the base photo itself, no image needed). Every other option loads
        // its own small transparent overlay image, independent of other zones.
        if(entry.materialZones && entry.materialZones.length){
          scene.materialZones = entry.materialZones.map(function(z){
            var options = (z.options || []).map(function(o, oi){
              return { key: o.key, label: o.label, src: o.src, type: null, img: null, videoEl: null, moods: toMoodStates(normalizeMoodMap(o.moods)) };
            });
            return { id: z.id || slugify(z.label), label: z.label, lat: z.lat, lon: z.lon, options: options };
          });
          scene.selection = {};
          scene.materialZones.forEach(function(zone){
            scene.selection[zone.id] = zone.options[0] ? zone.options[0].key : null;
            // Load overlay images for every option except the first (Default).
            zone.options.forEach(function(opt, oi){
              if(oi === 0 || !opt.src) return;
              loadMediaEntry(opt.src, opt.label, function(media){
                opt.type = media.type; opt.img = media.img; opt.videoEl = media.videoEl; opt.thumbSrc = media.thumbSrc;
              }, function(){});
            });
          });
        }

        hintEl.classList.add('hidden');
        if(activeSceneIndex === -1){
          switchScene(scenes.indexOf(scene));
          hideLoadingScreen();
        } else {
          renderScenePanel();
        }
        sceneLoadedCount++;
        updateLoadingUI();
        maybeTakeSnapshot();
        loadRest();
      }, function(){
        if(token !== projectLoadToken) return;
        sceneLoadedCount++;
        updateLoadingUI();
        maybeTakeSnapshot();
        if(sceneLoadedCount >= SCENE_MANIFEST.length && !scenes.length){
          hintEl.classList.remove('hidden');
          hintEl.textContent = 'Foto proyek ini tidak bisa dimuat. Periksa nama file di manifest.json.';
          hideLoadingScreen();
        }
        loadRest();
      });
    }

    loadEntryAsScene(SCENE_MANIFEST[0], 0);
  }

  var autoBtn = document.getElementById('autoBtn');
  autoBtn.addEventListener('click', function(){
    if(gyroEnabled) disableGyro();
    autoRotate = !autoRotate;
    autoBtn.classList.toggle('active', autoRotate);
  });

  // ---------- Kontrol gyroscope (gerakkan HP untuk melihat sekeliling) ----------
  var gyroBtn = document.getElementById('gyroBtn');
  var gyroEnabled = false;
  var gyroBaseline = null; // { heading, beta, yaw, pitch } — titik nol relatif saat dinyalakan
  var gyroListenerFn = null;

  function normalizeDeg180(d){
    d = d % 360;
    if(d > 180) d -= 360;
    if(d < -180) d += 360;
    return d;
  }

  function handleDeviceOrientation(e){
    if(e.beta === null || e.beta === undefined) return;
    // iOS: webkitCompassHeading (0=utara, bertambah searah jarum jam) lebih
    // stabil daripada alpha. Browser lain: pakai alpha (arahnya terbalik,
    // makanya dikalikan -1 di bawah).
    var usingCompassHeading = typeof e.webkitCompassHeading === 'number';
    var heading = usingCompassHeading ? e.webkitCompassHeading : e.alpha;
    if(heading === null || heading === undefined) return;

    if(!gyroBaseline){
      // Event pertama dipakai sebagai "titik nol" — supaya tidak bergantung
      // pada akurasi kompas asli perangkat, dan posisi HP saat tombol
      // ditekan menjadi arah pandang saat itu (tidak melompat).
      gyroBaseline = { heading: heading, beta: e.beta, yaw: yaw, pitch: pitch };
      return;
    }

    var deltaHeading = normalizeDeg180(heading - gyroBaseline.heading);
    var deltaBeta = e.beta - gyroBaseline.beta;
    var dir = usingCompassHeading ? -1 : 1;

    yaw = gyroBaseline.yaw + deltaHeading * dir;
    yaw = ((yaw % 360) + 360) % 360;
    pitch = Math.max(-89, Math.min(89, gyroBaseline.pitch - deltaBeta));
  }

  function attachGyro(){
    gyroBaseline = null;
    gyroListenerFn = handleDeviceOrientation;
    window.addEventListener('deviceorientation', gyroListenerFn, true);
    gyroEnabled = true;
    gyroBtn.classList.add('active');
    if(autoRotate){ autoRotate = false; autoBtn.classList.remove('active'); }
  }

  function disableGyro(){
    if(gyroListenerFn) window.removeEventListener('deviceorientation', gyroListenerFn, true);
    gyroListenerFn = null;
    gyroEnabled = false;
    gyroBaseline = null;
    if(gyroBtn) gyroBtn.classList.remove('active');
  }

  if(gyroBtn){
    gyroBtn.addEventListener('click', function(){
      if(gyroEnabled){ disableGyro(); return; }
      if(typeof DeviceOrientationEvent === 'undefined'){
        alert('Perangkat/browser ini tidak mendukung sensor gerak (gyroscope).');
        return;
      }
      if(typeof DeviceOrientationEvent.requestPermission === 'function'){
        // iOS Safari: wajib diminta lewat sentuhan pengguna langsung.
        DeviceOrientationEvent.requestPermission().then(function(state){
          if(state === 'granted') attachGyro();
          else alert('Izin sensor gerak ditolak. Aktifkan lewat Pengaturan > Safari > Posisi & Gerakan, lalu coba lagi.');
        }).catch(function(){
          alert('Gagal meminta izin sensor gerak di perangkat ini.');
        });
      } else {
        attachGyro();
      }
    });
  }

  // Rotasi layar (potret/lanskap) mengubah referensi sensor — mulai ulang
  // titik nol supaya pandangan tidak melompat tiba-tiba.
  window.addEventListener('orientationchange', function(){
    if(gyroEnabled) gyroBaseline = null;
  });

  document.getElementById('fsBtn').addEventListener('click', function(){
    var el = document.getElementById('stage');
    if(!document.fullscreenElement){
      if(el.requestFullscreen) el.requestFullscreen();
    } else {
      if(document.exitFullscreen) document.exitFullscreen();
    }
  });

  // ---------- Render loop ----------
  function render(){
    if(!currentProjectId){ requestAnimationFrame(render); return; } // halaman daftar proyek: tidak perlu menggambar
    stepViewMotion();
    if(autoRotate && !dragging && !viewAnimating){
      yaw = (yaw + 0.08) % 360;
    }

    resize();
    refreshVideoTexture();
    gl.clearColor(0.08, 0.07, 0.06, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    var aspect = canvas.width / canvas.height;
    var proj = mat4Perspective(fov * Math.PI/180, aspect, 0.1, 100);
    var view = mat4Multiply(mat4RotateX(pitch * Math.PI/180), mat4RotateY(-yaw * Math.PI/180));
    var mvp = mat4Multiply(proj, view);
    currentViewMatrix = view;

    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
    gl.enableVertexAttribArray(aPosition);
    gl.vertexAttribPointer(aPosition, 3, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
    gl.enableVertexAttribArray(aUV);
    gl.vertexAttribPointer(aUV, 2, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
    gl.uniformMatrix4fv(uMVP, false, new Float32Array(mvp));

    var blend = tickTransition();
    gl.uniform1f(uBlend, blend);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(uTex, 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, textureB);
    gl.uniform1i(uTexB, 1);

    gl.drawElements(gl.TRIANGLES, indices.length, gl.UNSIGNED_SHORT, 0);

    // ---- Material zone overlays (layered, transparent) ----
    if(activeSceneIndex !== -1){
      var activeScene = scenes[activeSceneIndex];
      if(activeScene.materialZones && activeScene.materialZones.length){
        gl.useProgram(overlayProgram);
        gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
        gl.enableVertexAttribArray(oPosition);
        gl.vertexAttribPointer(oPosition, 3, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
        gl.enableVertexAttribArray(oUV);
        gl.vertexAttribPointer(oUV, 2, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
        gl.uniformMatrix4fv(oMVP, false, new Float32Array(mvp));

        activeScene.materialZones.forEach(function(zone){
          var key = zoneStateKey(activeScene, zone.id);
          var st = zoneLayerState[key];
          if(!st) return;
          var op = tickZoneOpacity(st);
          if(op <= 0.002) return;
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, st.glTex);
          gl.uniform1i(oTex, 0);
          gl.uniform1f(oOpacity, op);
          gl.drawElements(gl.TRIANGLES, indices.length, gl.UNSIGNED_SHORT, 0);
        });

        gl.useProgram(program);
      }
    }

    var canvasRect = canvas.getBoundingClientRect();
    updateHotspotPositions(mvp, canvasRect.width, canvasRect.height);
    updateZonePositions(mvp, canvasRect.width, canvasRect.height);
    updatePlanCone();

    requestAnimationFrame(render);
  }
  updateFovReadout();
  requestAnimationFrame(render);

  createProjectsUI();
  applyAdminUI();
  loadManifestAndRoute();
})();
