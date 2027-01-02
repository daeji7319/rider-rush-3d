import { VEHICLES, PRESETS, PRESET_ORDER, DEFAULT_SAVE, DEV_MODE_BALANCE } from './config.js';
import { clamp, formatWon } from './util.js';
import { fmtDist, TURN_LABEL } from './nav.js';

const SAVE_KEY = 'rider-rush-3d-save-v1';
const $ = (id) => document.getElementById(id);

const OFFER_TIME = 15;
const PICKUP_TIME = 1.2;
const PICKUP_RADIUS = 6.5;
const DROP_RADIUS = 7.5;

export function createGame(ctx) {
  const { player, traffic, world, audio, nav } = ctx;

  // ── 저장 데이터 ────────────────────────────────────────────────
  const save = loadSave();
  let saveTimer = 0;
  function loadSave() {
    const base = { ...DEFAULT_SAVE, owned: [0] };
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return base;
      const d = JSON.parse(raw);
      const out = { ...base };
      if (typeof d.balance === 'number' && isFinite(d.balance)) out.balance = Math.round(d.balance);
      if (typeof d.rating === 'number' && isFinite(d.rating)) out.rating = clamp(d.rating, 1, 5);
      if (typeof d.deliveries === 'number') out.deliveries = Math.max(0, Math.round(d.deliveries));
      if (typeof d.bestFastest === 'number') out.bestFastest = d.bestFastest;
      if (Array.isArray(d.owned)) out.owned = Array.from(new Set([0, ...d.owned.filter((x) => Number.isInteger(x) && x >= 0 && x < VEHICLES.length)]));
      if (Number.isInteger(d.vehicle) && out.owned.includes(d.vehicle)) out.vehicle = d.vehicle;
      out.muted = !!d.muted;
      if (PRESETS[d.preset]) out.preset = d.preset;
      if (d.camera === 'first' || d.camera === 'third') out.camera = d.camera;
      if (typeof d.totalEarned === 'number') out.totalEarned = Math.max(0, d.totalEarned);
      out.dispatchEnabled = d.dispatchEnabled !== false; // 기본값은 배차 받기(ON)
      out.devMode = d.devMode === true; // 개발자 모드(기본 OFF)
      return out;
    } catch (e) {
      return base;
    }
  }
  function persist() {
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(save));
    } catch (e) {}
  }

  // ── 게임 상태 ──────────────────────────────────────────────────
  const G = {
    phase: 'title', // title | wait | offer | toPickup | pickup | toDrop | receipt
    paused: false,
    time: 0,
    nextOfferAt: 0,
    offer: null,
    order: null,
    receipt: null,
    route: null,
    progress: null,
    segIdx: 0,
    preset: save.preset || 'rain',
    tagTimer: 0,
    lastOfferTick: -1,
    dispatchEnabled: save.dispatchEnabled !== false,
    devMode: save.devMode === true,
    mapOpen: false,
    pin: null,        // 확대 지도에서 찍은 내비 목적지 핀
    pinRoute: null,
    pinProgress: null,
  };

  // DOM
  const el = {
    hud: $('hud'),
    chipBalance: $('chipBalance'),
    chipRating: $('chipRating'),
    presetBar: $('presetBar'),
    offer: $('offer'),
    offerTimer: $('offerTimer'),
    offerShop: $('offerShop'),
    offerAddr: $('offerAddr'),
    offerDist: $('offerDist'),
    offerFee: $('offerFee'),
    offerTags: $('offerTags'),
    offerBarFill: $('offerBarFill'),
    btnAccept: $('btnAccept'),
    btnDecline: $('btnDecline'),
    toasts: $('toasts'),
    speedVal: $('speedVal'),
    vehName: $('vehName'),
    energyFill: $('energyFill'),
    energyWrap: $('energyWrap'),
    phoneTurnIcon: $('phoneTurnIcon'),
    phoneTurnText: $('phoneTurnText'),
    phoneDist: $('phoneDist'),
    phoneTarget: $('phoneTarget'),
    receipt: $('receipt'),
    receiptStatus: $('receiptStatus'),
    receiptRows: $('receiptRows'),
    receiptTotal: $('receiptTotal'),
    receiptStars: $('receiptStars'),
    receiptTime: $('receiptTime'),
    btnNext: $('btnNext'),
    garage: $('garage'),
    garageBalance: $('garageBalance'),
    garageList: $('garageList'),
    garageStats: $('garageStats'),
    btnGarage: $('btnGarage'),
    btnGarageClose: $('btnGarageClose'),
    btnMute: $('btnMute'),
    btnDispatch: $('btnDispatch'),
    btnDev: $('btnDev'),
    dispatchMain: $('dispatchMain'),
    dispatchSub: $('dispatchSub'),
    camBtnLabel: $('camBtnLabel'),
    startBalance: $('startBalance'),
    startVehicle: $('startVehicle'),
    startRecord: $('startRecord'),
    hint: $('hint'),
  };

  // ── 토스트 ─────────────────────────────────────────────────────
  function toast(text, kind = '', ms = 2600) {
    const d = document.createElement('div');
    d.className = 'toast ' + kind;
    d.textContent = text;
    el.toasts.appendChild(d);
    while (el.toasts.children.length > 4) el.toasts.removeChild(el.toasts.firstChild);
    requestAnimationFrame(() => d.classList.add('show'));
    setTimeout(() => {
      d.classList.remove('show');
      setTimeout(() => d.remove(), 320);
    }, ms);
  }

  // ── 칩 · HUD ───────────────────────────────────────────────────
  let lastChip = { bal: null, rat: null, veh: null, spd: null, en: null };
  function updateChips() {
    const b = formatWon(save.balance);
    if (b !== lastChip.bal) {
      el.chipBalance.textContent = b;
      if (el.startBalance) el.startBalance.textContent = b;
      lastChip.bal = b;
    }
    const r = '★ ' + save.rating.toFixed(2);
    if (r !== lastChip.rat) {
      el.chipRating.textContent = r;
      el.chipRating.classList.toggle('low', save.rating < 3.5);
      lastChip.rat = r;
    }
  }

  let lastSpeed = -1;
  let lastEnergy = -1;
  function updateHud() {
    const s = player.state;
    const v = player.vehicle;
    const kmh = Math.round(s.speed * 3.6);
    if (kmh !== lastSpeed) {
      el.speedVal.textContent = String(kmh);
      lastSpeed = kmh;
    }
    if (v.name !== lastChip.veh) {
      el.vehName.textContent = v.name;
      lastChip.veh = v.name;
    }
    const en = Math.round(s.energy);
    const fuelFree = v.energy.drain === 0 || !G.dispatchEnabled;
    const hudKey = en + '|' + s.vehicle + '|' + (fuelFree ? 1 : 0);
    if (hudKey !== lastEnergy) {
      lastEnergy = hudKey;
      el.energyFill.style.width = (fuelFree ? 100 : clamp(en, 0, 100)) + '%';
      el.energyFill.className = fuelFree ? 'e-free' : en < 20 ? 'e-low' : en < 50 ? 'e-mid' : 'e-ok';
      if (el.energyWrap) el.energyWrap.title = fuelFree && v.energy.drain > 0 ? v.energy.label + ' 무료 (배차 OFF)' : v.energy.label + ' ' + en + '%';
    }
    updateChips();
    updatePhoneHud();
  }

  // ── 폰 내비 HUD (미니맵은 main이 그림) ─────────────────────────
  let lastPhone = '';
  function updatePhoneHud() {
    let turn = 'none';
    let distTxt = '--';
    let target = '배차 대기';
    let iconDeg = 0;
    let iconChar = '↑';
    if (G.order) {
      const poi = G.phase === 'toPickup' || G.phase === 'pickup' ? G.order.shop : G.order.drop;
      target = (G.phase === 'toPickup' || G.phase === 'pickup' ? '픽업 · ' : '배달 · ') + poi.name;
      if (G.phase === 'pickup') {
        turn = 'pickup';
        distTxt = '픽업 중…';
      } else if (G.progress) {
        turn = G.progress.turn;
        distTxt = (turn === 'arrive' ? '' : fmtDist(G.progress.dist) + ' · ') + TURN_LABEL[turn];
        if (turn === 'left') iconDeg = -90;
        else if (turn === 'right') iconDeg = 90;
        else if (turn === 'arrive') iconChar = '◎';
      }
    } else if (G.phase === 'offer') {
      target = '배차 요청 확인';
      turn = 'none';
      distTxt = '수락 대기';
    } else if (G.phase === 'receipt') {
      target = '정산 완료';
      distTxt = '다음 배차 준비';
    } else if (G.pin) {
      target = '목적지 · 내 핀';
      const pp = G.pinProgress;
      if (pp) {
        turn = pp.turn;
        distTxt = (turn === 'arrive' ? '' : fmtDist(pp.dist) + ' · ') + TURN_LABEL[turn];
        if (turn === 'left') iconDeg = -90;
        else if (turn === 'right') iconDeg = 90;
        else if (turn === 'arrive') iconChar = '◎';
      } else {
        turn = 'straight';
        distTxt = '경로 안내';
      }
    }
    const key = turn + '|' + distTxt + '|' + target + '|' + iconDeg + iconChar;
    if (key === lastPhone) return;
    lastPhone = key;
    el.phoneTurnText.textContent = turn === 'pickup' ? '픽업 중…' : TURN_LABEL[turn] || '대기';
    el.phoneTurnIcon.textContent = iconChar;
    el.phoneTurnIcon.style.transform = `rotate(${iconDeg}deg)`;
    el.phoneTurnIcon.className = 'turn-ic ' + (turn === 'arrive' ? 'arrive' : turn === 'pickup' ? 'pickup' : turn);
    el.phoneDist.textContent = distTxt;
    el.phoneTarget.textContent = target;
  }

  // ── 배차 생성 (실제 OSM POI 이름·좌표 사용) ─────────────────
  function makeOffer() {
    // 배차 안받기 상태에서는 어떤 경로로도 새 배차 제안을 만들지 않는다
    if (!G.dispatchEnabled) return false;
    if (G.phase !== 'wait') return false;
    const s = player.state;
    let pick = null;
    const allShops = world.shops;
    // 연속 월드: 전역 상점 목록에서 내 주변(2km) 상점을 우선 후보로 삼아 경로 탐색을 가볍게 유지
    const nearShops = allShops.filter((sh) => Math.hypot(sh.x - s.x, sh.z - s.z) < 2000);
    const shopPool = nearShops.length ? nearShops : allShops;
    const dropPool = nearShops.length ? world.drops.filter((d) => Math.hypot(d.x - s.x, d.z - s.z) < 3600) : world.drops;
    const dropsUse = dropPool.length ? dropPool : world.drops;
    for (let attempt = 0; attempt < 50; attempt++) {
      const shop = shopPool[Math.floor(Math.random() * shopPool.length)];
      if (!shop) break;
      const eucl = Math.hypot(shop.x - s.x, shop.z - s.z);
      if (eucl > 700) continue; // 경로 420m 이내 후보는 직선거리 700m 이내
      const pd = nav.buildRoute(s.x, s.z, shop.x, shop.z).length;
      if (pd < 50 || pd > 420) continue;
      const cands = dropsUse.filter((d) => {
        if (d.id === shop.id || d.name === shop.name) return false;
        const dd0 = Math.hypot(d.x - shop.x, d.z - shop.z);
        return dd0 >= 110 && dd0 <= 850;
      });
      if (!cands.length) continue;
      const drop = cands[Math.floor(Math.random() * cands.length)];
      const dd = nav.buildRoute(shop.x, shop.z, drop.x, drop.z).length;
      if (dd < 100 || dd > 800) continue;
      pick = { shop, drop, pickupDist: pd, dropDist: dd };
      break;
    }
    if (!pick) {
      const shop = shopPool[Math.floor(Math.random() * shopPool.length)];
      const drop = dropsUse.filter((d) => d.id !== shop.id)[Math.floor(Math.random() * Math.max(1, dropsUse.length - 1))] || dropsUse[0];
      pick = {
        shop,
        drop,
        pickupDist: nav.buildRoute(s.x, s.z, shop.x, shop.z).length,
        dropDist: nav.buildRoute(shop.x, shop.z, drop.x, drop.z).length,
      };
    }
    const base = Math.round((3000 + ((pick.pickupDist + pick.dropDist) / 100) * 620) / 100) * 100;
    const peak = Math.random() < 0.35 ? 1200 : 0;
    const rain = (PRESETS[G.preset] || PRESETS.rain).rain > 0.5 ? 1500 : 0;
    const offer = { ...pick, base, peak, rain, total: base + peak + rain, expireAt: G.time + OFFER_TIME };
    G.offer = offer;
    G.phase = 'offer';
    audio.chime();
    // 카드 채우기
    el.offerShop.textContent = offer.shop.name;
    el.offerAddr.textContent = offer.drop.name;
    el.offerDist.textContent = `픽업 ${fmtDist(offer.pickupDist)} · 배달 ${fmtDist(offer.dropDist)}`;
    el.offerFee.textContent = formatWon(offer.total);
    let tags = `<span class="otag base">기본료 ${formatWon(offer.base)}</span>`;
    if (offer.rain) tags += `<span class="otag rain">우천 할증 +${formatWon(offer.rain)}</span>`;
    if (offer.peak) tags += `<span class="otag peak">피크타임 +${formatWon(offer.peak)}</span>`;
    el.offerTags.innerHTML = tags;
    el.offer.classList.remove('hidden');
    G.lastOfferTick = -1;
    return true;
  }

  function updateOfferCard() {
    if (!G.offer) return;
    const remain = Math.max(0, G.offer.expireAt - G.time);
    const sec = Math.ceil(remain);
    if (sec !== G.lastOfferTick) {
      G.lastOfferTick = sec;
      el.offerTimer.textContent = sec + '초';
      el.offerBarFill.style.width = clamp((remain / OFFER_TIME) * 100, 0, 100) + '%';
      el.offerTimer.classList.toggle('urgent', remain <= 5);
    }
  }

  function hideOffer() {
    G.offer = null;
    el.offer.classList.add('hidden');
  }

  function acceptOffer() {
    if (G.phase !== 'offer' || !G.offer || G.paused) return;
    const o = G.offer;
    audio.accept();
    G.order = {
      shop: o.shop,
      drop: o.drop,
      base: o.base,
      peak: o.peak,
      rain: o.rain,
      pickupDist: o.pickupDist,
      dropDist: o.dropDist,
      acceptedAt: G.time,
      pickupAt: null,
      violations: 0,
      collisions: 0,
      violationFee: 0,
      collisionFee: 0,
      starDelta: 0,
    };
    hideOffer();
    G.phase = 'toPickup';
    setRouteTo(o.shop);
    world.setTarget('pickup', o.shop);
    toast(`${o.shop.name} 픽업지로 이동하세요`, 'good');
    updateChips();
  }

  function declineOffer(auto = false) {
    if (G.phase !== 'offer') return;
    hideOffer();
    audio.decline();
    G.phase = 'wait';
    G.nextOfferAt = G.dispatchEnabled ? G.time + (auto ? 2.0 : 3.5) : Infinity;
    if (auto && G.dispatchEnabled) toast('배차 시간 초과 — 다음 배차를 기다립니다', '');
  }

  function setRouteTo(poi) {
    const s = player.state;
    G.route = nav.buildRoute(s.x, s.z, poi.x, poi.z);
    G.segIdx = 0;
    G.progress = nav.routeProgress(G.route, s.x, s.z, 0);
  }

  function startPickup() {
    G.phase = 'pickup';
    G.order.pickupAt = G.time;
    G.order.pickupStart = G.time;
    audio.pickup();
    toast('가게에서 픽업 중…', '');
  }

  function completePickup() {
    G.order.pickupAt = G.time;
    G.phase = 'toDrop';
    setRouteTo(G.order.drop);
    world.setTarget('drop', G.order.drop);
    toast(`픽업 완료! ${G.order.drop.name}(으)로 배달하세요`, 'good');
  }

  function finishDelivery() {
    const o = G.order;
    const serviceTime = Math.max(0.1, G.time - (o.pickupAt ?? o.acceptedAt));
    const totalTime = G.time - o.acceptedAt;
    const v = player.vehicle;
    const par = o.dropDist / Math.max(6, v.top * 0.58) + 14;
    const fastBonus = serviceTime <= par ? Math.min(2500, 1000 + Math.round((par - serviceTime) * 40)) : 0;
    const fuelCost = player.refill();
    const total = o.base + o.peak + o.rain + fastBonus - o.violationFee - o.collisionFee - fuelCost;

    save.balance += total;
    save.deliveries += 1;
    save.totalEarned += Math.max(0, total);
    if (!save.bestFastest || totalTime < save.bestFastest) save.bestFastest = totalTime;
    persist();

    const rows = [];
    rows.push({ label: '기본료', value: o.base });
    if (fastBonus > 0) rows.push({ label: '빠른 배달 보너스', value: fastBonus, note: `목표 ${Math.round(par)}초 · 실제 ${Math.round(serviceTime)}초` });
    if (o.peak) rows.push({ label: '피크타임 할증', value: o.peak });
    if (o.rain) rows.push({ label: '우천 할증', value: o.rain });
    if (o.violationFee) rows.push({ label: `신호 위반 과태료 (${o.violations}건)`, value: -o.violationFee, neg: true });
    if (o.collisionFee) rows.push({ label: `접촉 사고 감점 (${o.collisions}건)`, value: -o.collisionFee, neg: true });
    if (fuelCost > 0) rows.push({ label: `${v.energy.label}비`, value: -fuelCost, neg: true });
    G.receipt = { rows, total, totalTime, serviceTime, starDelta: o.starDelta, fastBonus, dropName: o.drop.name };
    G.order = null;
    G.route = null;
    G.progress = null;
    G.phase = 'receipt';
    G.paused = true;
    world.setTarget(null, null);
    audio.complete();
    showReceipt();
    updateChips();
  }

  function showReceipt() {
    const r = G.receipt;
    if (el.receiptStatus) el.receiptStatus.textContent = `${r.dropName || '고객'} 배달 완료!`;
    el.receiptTime.textContent = `총 ${Math.round(r.totalTime)}초 · 배달 ${Math.round(r.serviceTime)}초`;
    el.receiptRows.innerHTML = r.rows
      .map(
        (row) =>
          `<div class="rrow${row.neg ? ' neg' : ''}"><div class="rlabel">${row.label}${row.note ? `<small>${row.note}</small>` : ''}</div><div class="rval">${row.value < 0 ? '−' : '+'}${formatWon(Math.abs(row.value))}</div></div>`
      )
      .join('');
    el.receiptTotal.textContent = (r.total < 0 ? '−' : '+') + formatWon(Math.abs(r.total));
    el.receiptTotal.className = 'rtotal-val ' + (r.total < 0 ? 'neg' : 'pos');
    const delta = r.starDelta;
    el.receiptStars.textContent = `고객 별점 ★ ${save.rating.toFixed(2)}${delta ? ` (${delta > 0 ? '+' : '−'}${Math.abs(delta).toFixed(2)})` : ''}`;
    el.receiptStars.className = 'receipt-stars' + (delta < 0 ? ' down' : '');
    el.receipt.classList.remove('hidden');
  }

  function nextOrder() {
    if (G.phase !== 'receipt') return;
    el.receipt.classList.add('hidden');
    G.receipt = null;
    G.paused = false;
    G.phase = 'wait';
    G.nextOfferAt = G.dispatchEnabled ? G.time + 1.6 : Infinity;
    if (G.pin) recomputePinRoute();
  }

  // ── 배차 받기 / 안받기 토글 ───────────────────────────────────
  function updateDispatchUI() {
    if (!el.btnDispatch) return;
    const on = G.dispatchEnabled;
    el.btnDispatch.classList.toggle('on', on);
    el.btnDispatch.classList.toggle('off', !on);
    el.btnDispatch.setAttribute('aria-pressed', String(on));
    el.btnDispatch.setAttribute('aria-label', on ? '배차 받기 켜짐 — 누르면 배차 안받기' : '배차 안받기 꺼짐 — 누르면 배차 받기');
    if (el.dispatchMain) el.dispatchMain.textContent = on ? '배차 받기' : '배차 안받기';
    if (el.dispatchSub) el.dispatchSub.textContent = on ? 'ON · 받는 중' : 'OFF · 연료 무료';
    if (el.btnNext) el.btnNext.textContent = on ? '다음 배차 받기' : '확인 (배차 OFF)';
  }
  function setDispatchEnabled(on, silent = false) {
    on = !!on;
    if (G.dispatchEnabled === on) {
      updateDispatchUI();
      return;
    }
    G.dispatchEnabled = on;
    save.dispatchEnabled = on;
    persist();
    if (!on) {
      // 진행 중인 배차 제안은 즉시 닫고, 다시 켤 때까지 새 제안을 예약하지 않는다
      if (G.phase === 'offer') {
        hideOffer();
        audio.decline();
        G.phase = 'wait';
      }
      G.nextOfferAt = Infinity;
      if (!silent) toast('배차 안받기 — 새 배차 없음 · 연료 무료 주행', '', 3200);
    } else {
      if (G.phase === 'wait') G.nextOfferAt = G.time + 1.2;
      if (!silent) toast('배차 받기 시작 — 곧 새 배차가 도착합니다', 'good');
    }
    updateDispatchUI();
    updatePhoneHud();
  }
  function toggleDispatch() {
    setDispatchEnabled(!G.dispatchEnabled);
  }

  // ── 개발자 모드 토글: ON이면 잔고를 ₩100,000,000으로 지급 ─────────
  function updateDevUI() {
    if (!el.btnDev) return;
    const on = save.devMode === true;
    el.btnDev.classList.toggle('on', on);
    el.btnDev.setAttribute('aria-pressed', String(on));
    el.btnDev.setAttribute('aria-label', on ? '개발자 모드 켜짐 — 누르면 끄기' : '개발자 모드 꺼짐 — 누르면 켜고 잔고 1억 지급');
    const lbl = el.btnDev.querySelector('.dev-label');
    if (lbl) lbl.textContent = on ? '개발자 ON' : '개발자';
  }
  function setDevMode(on, silent = false) {
    on = !!on;
    save.devMode = on;
    G.devMode = on;
    if (on) save.balance = DEV_MODE_BALANCE; // 켤 때마다 잔고 ₩1억으로 설정
    persist();
    updateDevUI();
    updateChips();
    refreshStartInfo();
    if (el.garage && !el.garage.classList.contains('hidden')) renderGarage();
    if (!silent) toast(on ? '개발자 모드 ON — 잔고 ₩100,000,000' : '개발자 모드 OFF', on ? 'good' : '', 3000);
  }
  function toggleDevMode() {
    setDevMode(!(save.devMode === true));
  }

  // ── 확대 지도 핀 · 내비 목적지 · 이동 ─────────────────────────
  function recomputePinRoute() {
    if (!G.pin) { G.pinRoute = null; G.pinProgress = null; return; }
    const s = player.state;
    G.pinRoute = nav.buildRoute(s.x, s.z, G.pin.x, G.pin.z);
    G.pinProgress = nav.routeProgress(G.pinRoute, s.x, s.z, 0);
  }
  function setNavigationPin(pin, silent = false) {
    if (G.order) return false;
    if (!pin || !Number.isFinite(pin.x) || !Number.isFinite(pin.z)) return false;
    G.pin = {
      x: pin.x, z: pin.z,
      rawX: Number.isFinite(pin.rawX) ? pin.rawX : pin.x,
      rawZ: Number.isFinite(pin.rawZ) ? pin.rawZ : pin.z,
      road: pin.road || '도로', e: pin.e, da: pin.da,
    };
    recomputePinRoute();
    if (!silent) toast(`내비 목적지 설정 · ${G.pin.road} (${fmtDist(G.pinRoute.length)})`, 'good');
    updatePhoneHud();
    return true;
  }
  function clearNavigationPin(silent = false) {
    const had = !!G.pin;
    G.pin = null;
    G.pinRoute = null;
    G.pinProgress = null;
    updatePhoneHud();
    if (had && !silent) toast('핀 목적지를 취소했습니다', '');
  }
  function teleportToPin() {
    // 배달 수락 전 자유 주행(wait)일 때만 안전하게 이동한다
    if (G.phase !== 'wait' || G.order || !G.pin) return false;
    const e = nav.edges[G.pin.e];
    if (!e) return false;
    const da = clamp(Number.isFinite(G.pin.da) ? G.pin.da : 0, 0, e.len);
    const pt = nav.sampleEdge(e.i, da, 1);
    const off = e.lane && Number.isFinite(e.lane.laneCenter) ? e.lane.laneCenter : 1.5;
    // 진행 방향 오른쪽 차로에 안전하게 선다
    const x = pt.x + Math.cos(pt.heading) * off;
    const z = pt.z - Math.sin(pt.heading) * off;
    const prevEnergy = player.state.energy;
    player.reset(x, z, pt.heading);
    player.state.energy = prevEnergy; // 이동으로 배터리가 충전되지 않게 유지
    G.segIdx = 0;
    if (G.pin) recomputePinRoute();
    if (typeof G.onTeleport === 'function') G.onTeleport();
    toast('핀 위치로 이동했습니다', 'good');
    updateHud();
    return { x, z, heading: pt.heading };
  }
  function setMapOpen(open) {
    open = !!open;
    if (open) {
      if (G.phase === 'title' || G.paused || G.phase === 'receipt') return false;
      G.mapOpen = true;
    } else {
      G.mapOpen = false;
    }
    return true;
  }

  // ── 위반 · 충돌 콜백 ───────────────────────────────────────────
  player.callbacks.onViolation = () => {
    audio.violation();
    const inOrder = G.order && (G.phase === 'toPickup' || G.phase === 'pickup' || G.phase === 'toDrop');
    if (inOrder) {
      G.order.violations += 1;
      G.order.violationFee += 3000;
      G.order.starDelta -= 0.1;
    } else {
      save.balance = Math.max(0, save.balance - 3000);
    }
    save.rating = clamp(save.rating - 0.1, 1, 5);
    toast('신호 위반 과태료 −₩3,000 (−0.1★)', 'bad');
    updateChips();
    persist();
  };
  player.callbacks.onCrash = () => {
    audio.crash();
    const inOrder = G.order && (G.phase === 'toPickup' || G.phase === 'pickup' || G.phase === 'toDrop');
    // 배달 중이 아닐 때는 시민 차량이 서 있는 플레이어를 들이받아도 감점하지 않음
    if (!inOrder) return;
    G.order.collisions += 1;
    G.order.collisionFee += 2000;
    G.order.starDelta -= 0.05;
    save.rating = clamp(save.rating - 0.05, 1, 5);
    toast('접촉 사고 −₩2,000 (−0.05★)', 'bad');
    updateChips();
    persist();
  };
  player.callbacks.onBump = () => {
    audio.bump();
  };

  // ── 프리셋 ─────────────────────────────────────────────────────
  function setPreset(id) {
    if (!PRESETS[id]) return;
    G.preset = id;
    save.preset = id;
    const p = world.applyPreset(id);
    traffic.applyPreset(p);
    player.applyPreset(p);
    audio.setRain(p.rain);
    if (el.presetBar) {
      el.presetBar.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.preset === id));
    }
    persist();
  }

  // ── 상점(차고) ─────────────────────────────────────────────────
  function statBar(label, ratio) {
    const w = Math.round(clamp(ratio, 0, 1) * 100);
    return `<div class="gstat"><span>${label}</span><div class="gbar"><i style="width:${w}%"></i></div></div>`;
  }
  function renderGarage() {
    el.garageBalance.textContent = '보유 ' + formatWon(save.balance);
    const cur = save.vehicle;
    el.garageStats.textContent = `완료 배달 ${save.deliveries}건 · 최단 배달 ${save.bestFastest ? Math.round(save.bestFastest) + '초' : '-'} · 누적 수입 ${formatWon(save.totalEarned)}`;
    el.garageList.innerHTML = '';
    VEHICLES.forEach((v, i) => {
      const owned = save.owned.includes(i);
      const current = cur === i;
      const afford = save.balance >= v.price;
      const card = document.createElement('div');
      card.className = 'gcard' + (current ? ' current' : '') + (owned ? ' owned' : '');
      const btnLabel = current ? '탑승 중' : owned ? '탑승하기' : afford ? '구매하고 탑승' : '잔액 부족';
      card.innerHTML = `
        <div class="gcard-top">
          <div class="ginfo">
            <div class="gname">${v.name} <span class="gtag">${v.tag}</span></div>
            <div class="gdesc">${v.desc}</div>
          </div>
          <div class="gprice">${owned ? (current ? '탑승 중' : '보유') : formatWon(v.price)}</div>
        </div>
        <div class="gstats">
          ${statBar('속도', v.top / 50)}
          ${statBar('가속', v.accel / 24)}
          ${statBar('조향', v.turn / 3.2)}
          ${statBar('유지비', v.energy.cost === 0 ? 1 : 1 - v.energy.cost / 300)}
        </div>
        <button class="gbtn" data-i="${i}" ${current ? 'disabled' : ''} ${!owned && !afford ? 'disabled' : ''}>${btnLabel}</button>`;
      el.garageList.appendChild(card);
    });
    el.garageList.querySelectorAll('.gbtn').forEach((b) => {
      b.addEventListener('click', () => pickVehicle(+b.dataset.i));
    });
  }
  function pickVehicle(i) {
    const v = VEHICLES[i];
    const owned = save.owned.includes(i);
    if (!owned) {
      if (save.balance < v.price) return;
      save.balance -= v.price;
      save.owned.push(i);
      audio.coin();
      toast(`${v.name} 구매 완료!`, 'good');
    } else {
      audio.click();
    }
    save.vehicle = i;
    save.rating = save.rating; // 유지
    player.setVehicle(i);
    audio.setVehicle(v.id);
    player.applyPreset(world.preset);
    persist();
    renderGarage();
    updateChips();
    updateHud();
  }
  function openGarage() {
    if (G.phase === 'title') return;
    G.paused = true;
    audio.click();
    renderGarage();
    el.garage.classList.remove('hidden');
  }
  function closeGarage() {
    el.garage.classList.add('hidden');
    if (G.phase !== 'receipt') G.paused = false;
  }

  // ── 토글: 음소거 ───────────────────────────────────────────────
  function toggleMute() {
    save.muted = !save.muted;
    audio.setMuted(save.muted);
    el.btnMute.classList.toggle('muted', save.muted);
    el.btnMute.querySelector('.ulabel').textContent = save.muted ? '꺼짐' : '소리';
    if (el.btnMute) el.btnMute.setAttribute('aria-pressed', String(save.muted));
    persist();
  }

  // ── 시작 ───────────────────────────────────────────────────────
  function refreshStartInfo() {
    if (el.startBalance) el.startBalance.textContent = formatWon(save.balance);
    if (el.startVehicle) el.startVehicle.textContent = VEHICLES[save.vehicle].name;
    if (el.startRecord) el.startRecord.textContent = save.deliveries > 0 ? `배달 ${save.deliveries}건 · 최단 배달 ${Math.round(save.bestFastest)}초` : '첫 배달을 기다리는 중';
  }

  function start() {
    if (G.phase !== 'title') return;
    audio.init();
    audio.resume();
    audio.setMuted(save.muted);
    audio.setVehicle(VEHICLES[save.vehicle].id);
    el.btnMute.classList.toggle('muted', save.muted);
    el.btnMute.querySelector('.ulabel').textContent = save.muted ? '꺼짐' : '소리';
    player.setVehicle(save.vehicle);
    const st = world.start;
    const h0 = st.heading || 0;
    // 도로 중앙선이 아니라 오른쪽 차로(우측통행) 한가운데에서 출발
    const near = nav.nearestOnGraph(st.x, st.z);
    const nearE = near ? nav.edges[near.e] : null;
    const off = nearE ? nearE.lane.laneCenter : 1.5;
    player.reset(st.x + -Math.cos(h0) * off, st.z + Math.sin(h0) * off, h0);
    player.applyPreset(world.preset);
    G.phase = 'wait';
    G.time = 0;
    G.nextOfferAt = G.dispatchEnabled ? 1.4 : Infinity;
    G.paused = false;
    G.mapOpen = false;
    clearNavigationPin(true);
    updateDispatchUI();
    updateChips();
    updateHud();
    toast('왼손 조향 · 오른손 가속/브레이크 · 배차가 오면 수락!', '', 3600);
  }

  // ── 메인 틱 ────────────────────────────────────────────────────
  function tick(dt, input) {
    if (G.phase === 'title' || G.paused || G.mapOpen) return;
    G.time += dt;

    if (G.phase === 'wait' && G.dispatchEnabled && G.time >= G.nextOfferAt) {
      makeOffer();
    }
    if (G.phase === 'offer') {
      updateOfferCard();
      if (G.time >= G.offer.expireAt) declineOffer(true);
    }

    // 플레이어 물리 — 신호 판정도 3D 신호등과 같은 시계(traffic.time)를 쓴다
    player.update(dt, input, traffic.time);

    // 내비 진행
    if ((G.phase === 'toPickup' || G.phase === 'toDrop') && G.route) {
      const s = player.state;
      G.progress = nav.routeProgress(G.route, s.x, s.z, G.segIdx);
      G.segIdx = G.progress.segIdx;
      const poi = G.phase === 'toPickup' ? G.order.shop : G.order.drop;
      const dPoi = Math.hypot(s.x - poi.x, s.z - poi.z);
      if (G.phase === 'toPickup' && dPoi < PICKUP_RADIUS) startPickup();
      else if (G.phase === 'toDrop' && dPoi < DROP_RADIUS) finishDelivery();
    } else if (G.phase === 'pickup') {
      player.update(0, { steer: 0, throttle: 0, brake: 1 }, traffic.time);
      G.order.pickupTimer = (G.order.pickupTimer ?? PICKUP_TIME) - dt;
      const dPoi = Math.hypot(player.state.x - G.order.shop.x, player.state.z - G.order.shop.z);
      if (dPoi > PICKUP_RADIUS + 4.5) {
        G.phase = 'toPickup';
        toast('픽업이 취소됐어요 — 가게로 돌아오세요', '');
      } else if (G.order.pickupTimer <= 0) {
        completePickup();
      }
    }

    // 확대 지도에서 지정한 핀 목적지까지의 내비 진행 (배달 중에는 배달 경로가 우선)
    if (!G.order && G.phase !== 'receipt' && G.pin && G.pinRoute) {
      const s = player.state;
      if (G.pinRoute.poly.length < 2) G.pinRoute = nav.buildRoute(s.x, s.z, G.pin.x, G.pin.z);
      const pp = nav.routeProgress(G.pinRoute, s.x, s.z, G.pinProgress ? G.pinProgress.segIdx : 0);
      G.pinProgress = pp;
    }

    updateHud();
  }

  // ── 미니맵용 상태 ──────────────────────────────────────────────
  function getNavState() {
    const s = player.state;
    let target = null;
    let route = null;
    if (G.order) {
      const poi = G.phase === 'toPickup' || G.phase === 'pickup' ? G.order.shop : G.order.drop;
      target = { x: poi.x, z: poi.z, kind: G.phase === 'toPickup' || G.phase === 'pickup' ? 'pickup' : 'drop' };
      route = G.route && G.phase !== 'pickup' ? G.route.poly : null;
    } else if (G.pin && G.pinRoute) {
      target = { x: G.pin.x, z: G.pin.z, kind: 'pin' };
      route = G.pinRoute.poly;
    }
    return {
      px: s.x,
      pz: s.z,
      heading: s.heading,
      speed: s.speed,
      route,
      target,
      signalState: (nodeIdx) => traffic.signalState(nodeIdx),
      time: G.time,
      active: G.phase !== 'title',
    };
  }

  // 확대 지도가 그릴 상태(픽업·배달 양쪽 핀, 핀·핀 경로 포함)
  function getMapState() {
    const s = player.state;
    return {
      px: s.x, pz: s.z, heading: s.heading,
      phase: G.phase,
      dispatchEnabled: G.dispatchEnabled,
      shop: G.order ? { x: G.order.shop.x, z: G.order.shop.z, name: G.order.shop.name } : null,
      drop: G.order ? { x: G.order.drop.x, z: G.order.drop.z, name: G.order.drop.name } : null,
      targetKind: G.order ? (G.phase === 'toPickup' || G.phase === 'pickup' ? 'pickup' : 'drop') : null,
      orderRoute: G.route ? G.route.poly : null,
      pin: G.pin,
      pinRoute: G.pinRoute ? G.pinRoute.poly : null,
      pinDist: G.pinRoute ? G.pinRoute.length : 0,
    };
  }

  // ── 버튼 바인딩 ────────────────────────────────────────────────
  el.btnAccept.addEventListener('click', (e) => {
    e.preventDefault();
    acceptOffer();
  });
  el.btnDecline.addEventListener('click', (e) => {
    e.preventDefault();
    declineOffer();
  });
  el.btnNext.addEventListener('click', () => nextOrder());
  el.btnGarage.addEventListener('click', () => openGarage());
  el.btnGarageClose.addEventListener('click', () => closeGarage());
  el.btnMute.addEventListener('click', () => toggleMute());
  if (el.btnDispatch) {
    el.btnDispatch.addEventListener('click', (e) => {
      e.preventDefault();
      audio.click();
      toggleDispatch();
    });
  }
  if (el.btnDev) {
    el.btnDev.addEventListener('click', (e) => {
      e.preventDefault();
      audio.click();
      toggleDevMode();
    });
  }
  if (el.presetBar) {
    el.presetBar.querySelectorAll('button').forEach((b) => {
      b.addEventListener('click', () => {
        audio.click();
        setPreset(b.dataset.preset);
      });
    });
  }

  // 배차 OFF(자유 주행) 동안에는 연료가 전혀 줄지 않는다 (player.js physicsStep의 fuelOff 게이트)
  player.callbacks.fuelPaused = () => !G.dispatchEnabled;

  // 초기 상태 반영
  player.setVehicle(save.vehicle);
  world.applyPreset(G.preset);
  traffic.applyPreset(world.preset);
  player.applyPreset(world.preset);
  audio.setRain(world.preset.rain);
  audio.setVehicle(VEHICLES[save.vehicle].id);
  audio.setMuted(save.muted);
  if (el.presetBar) el.presetBar.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.preset === G.preset));
  refreshStartInfo();
  updateChips();
  updateDispatchUI();
  updateDevUI();
  updateHud();

  return {
    state: G,
    save,
    start,
    tick,
    acceptOffer,
    declineOffer,
    nextOrder,
    setPreset,
    openGarage,
    closeGarage,
    toggleMute,
    toggleDispatch,
    setDispatchEnabled,
    setDevMode,
    toggleDevMode,
    setNavigationPin,
    clearNavigationPin,
    teleportToPin,
    setMapOpen,
    getNavState,
    getMapState,
    updateChips,
    refreshStartInfo,
    persist,
    get paused() {
      return G.paused || G.mapOpen;
    },
    get phase() {
      return G.phase;
    },
  };
}
