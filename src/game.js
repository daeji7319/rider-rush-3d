import { VEHICLES, PRESETS, PRESET_ORDER, DEFAULT_SAVE } from './config.js';
import { clamp, formatWon } from './util.js';
import { buildRoute, routeProgress, fmtDist, TURN_LABEL } from './nav.js';

const SAVE_KEY = 'rider-rush-3d-save-v1';
const $ = (id) => document.getElementById(id);

const OFFER_TIME = 15;
const PICKUP_TIME = 1.2;
const PICKUP_RADIUS = 5.5;
const DROP_RADIUS = 6.2;

export function createGame(ctx) {
  const { player, traffic, world, audio } = ctx;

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
      if (typeof d.wins === 'number') out.wins = Math.max(0, Math.round(d.wins));
      if (typeof d.bestRank === 'number') out.bestRank = d.bestRank;
      if (typeof d.bestFastest === 'number') out.bestFastest = d.bestFastest;
      if (Array.isArray(d.owned)) out.owned = Array.from(new Set([0, ...d.owned.filter((x) => Number.isInteger(x) && x >= 0 && x < VEHICLES.length)]));
      if (Number.isInteger(d.vehicle) && out.owned.includes(d.vehicle)) out.vehicle = d.vehicle;
      out.muted = !!d.muted;
      if (PRESETS[d.preset]) out.preset = d.preset;
      if (d.camera === 'first' || d.camera === 'third') out.camera = d.camera;
      if (typeof d.totalEarned === 'number') out.totalEarned = Math.max(0, d.totalEarned);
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
    rank: 1,
    preset: save.preset || 'rain',
    tagTimer: 0,
    lastOfferTick: -1,
  };

  // DOM
  const el = {
    hud: $('hud'),
    chipBalance: $('chipBalance'),
    chipRating: $('chipRating'),
    chipRank: $('chipRank'),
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
    receiptRank: $('receiptRank'),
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
  let lastChip = { bal: null, rat: null, rank: null, veh: null, spd: null, en: null };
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
    const rk = G.order ? `${G.rank}위 / ${1 + traffic.riders.length}명` : '';
    if (rk !== lastChip.rank) {
      el.chipRank.textContent = rk;
      el.chipRank.classList.toggle('hidden', !G.order);
      lastChip.rank = rk;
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
    if (en !== lastEnergy) {
      lastEnergy = en;
      el.energyFill.style.width = clamp(en, 0, 100) + '%';
      el.energyFill.className = v.energy.drain === 0 ? 'e-free' : en < 20 ? 'e-low' : en < 50 ? 'e-mid' : 'e-ok';
      if (el.energyWrap) el.energyWrap.title = v.energy.label + ' ' + en + '%';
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

  // ── 배차 생성 ──────────────────────────────────────────────────
  function makeOffer() {
    const s = player.state;
    let pick = null;
    for (let attempt = 0; attempt < 40; attempt++) {
      const shop = world.shops[Math.floor(Math.random() * world.shops.length)];
      const pd = buildRoute(s.x, s.z, shop.x, shop.z).length;
      if (pd < 60 || pd > 360) continue;
      const cands = world.drops.filter((d) => {
        if (d.id === shop.id) return false;
        const dd = Math.abs(d.bx - shop.bx) + Math.abs(d.bz - shop.bz);
        return dd >= 1 && dd <= 5;
      });
      if (!cands.length) continue;
      const drop = cands[Math.floor(Math.random() * cands.length)];
      const dd = buildRoute(shop.x, shop.z, drop.x, drop.z).length;
      if (dd < 80) continue;
      pick = { shop, drop, pickupDist: pd, dropDist: dd };
      break;
    }
    if (!pick) {
      const shop = world.shops[Math.floor(Math.random() * world.shops.length)];
      const drop = world.drops.find((d) => d.id !== shop.id);
      pick = {
        shop,
        drop,
        pickupDist: buildRoute(s.x, s.z, shop.x, shop.z).length,
        dropDist: buildRoute(shop.x, shop.z, drop.x, drop.z).length,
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
    traffic.startOrder(o.shop, o.drop, player.vehicle.top, player.state.x, player.state.z);
    toast('배차 수락! 픽업지로 이동하세요', 'good');
    updateChips();
  }

  function declineOffer(auto = false) {
    if (G.phase !== 'offer') return;
    hideOffer();
    audio.decline();
    G.phase = 'wait';
    G.nextOfferAt = G.time + (auto ? 2.0 : 3.5);
    if (auto) toast('배차 시간 초과 — 다음 배차를 기다립니다', '');
  }

  function setRouteTo(poi) {
    const s = player.state;
    G.route = buildRoute(s.x, s.z, poi.x, poi.z);
    G.segIdx = 0;
    G.progress = routeProgress(G.route, s.x, s.z, 0);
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
    const ahead = traffic.riders.filter((r) => r.place > 0).length;
    const rank = clamp(ahead + 1, 1, 1 + traffic.riders.length);
    const pct = [0.3, 0.18, 0.1, 0.04, 0, 0][rank - 1] || 0;
    const rankBonus = Math.round((o.base * pct) / 100) * 100;
    const fuelCost = player.refill();
    const total = o.base + o.peak + o.rain + fastBonus + rankBonus - o.violationFee - o.collisionFee - fuelCost;

    save.balance += total;
    save.deliveries += 1;
    save.totalEarned += Math.max(0, total);
    if (rank === 1) save.wins += 1;
    if (rank < save.bestRank) save.bestRank = rank;
    if (!save.bestFastest || totalTime < save.bestFastest) save.bestFastest = totalTime;
    persist();

    const rows = [];
    rows.push({ label: '기본료', value: o.base });
    if (fastBonus > 0) rows.push({ label: '빠른 배달 보너스', value: fastBonus, note: `목표 ${Math.round(par)}초 · 실제 ${Math.round(serviceTime)}초` });
    if (rankBonus > 0) rows.push({ label: `순위 보너스 (${rank}위)`, value: rankBonus });
    if (o.peak) rows.push({ label: '피크타임 할증', value: o.peak });
    if (o.rain) rows.push({ label: '우천 할증', value: o.rain });
    if (o.violationFee) rows.push({ label: `신호 위반 과태료 (${o.violations}건)`, value: -o.violationFee, neg: true });
    if (o.collisionFee) rows.push({ label: `접촉 사고 감점 (${o.collisions}건)`, value: -o.collisionFee, neg: true });
    if (fuelCost > 0) rows.push({ label: `${v.energy.label}비`, value: -fuelCost, neg: true });
    G.receipt = { rows, total, rank, totalTime, serviceTime, starDelta: o.starDelta, fastBonus, rankBonus };
    G.order = null;
    G.route = null;
    G.progress = null;
    G.phase = 'receipt';
    G.paused = true;
    traffic.endOrder();
    world.setTarget(null, null);
    audio.complete();
    showReceipt();
    updateChips();
  }

  function showReceipt() {
    const r = G.receipt;
    el.receiptRank.textContent = `${1 + traffic.riders.length}명 중 ${r.rank}위로 배달 완료!`;
    el.receiptRank.className = 'receipt-rank rank-' + Math.min(r.rank, 4);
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
    G.nextOfferAt = G.time + 1.6;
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
    if (inOrder) {
      G.order.collisions += 1;
      G.order.collisionFee += 2000;
      G.order.starDelta -= 0.05;
    } else {
      save.balance = Math.max(0, save.balance - 2000);
    }
    save.rating = clamp(save.rating - 0.05, 1, 5);
    toast('접촉 사고 −₩2,000 (−0.05★)', 'bad');
    updateChips();
    persist();
  };
  player.callbacks.onBump = () => {
    audio.bump();
  };

  traffic.onRiderFinish = (r, place) => {
    if (G.phase === 'toPickup' || G.phase === 'pickup' || G.phase === 'toDrop') {
      if (place === 1) toast(`${r.name}가 1위로 도착!`, '');
      else if (place === 2) toast(`${r.name} 2위 도착`, '');
    }
  };

  // ── 순위 계산 ──────────────────────────────────────────────────
  let rankCalcCd = 0;
  function calcRank() {
    if (!G.order || !G.progress) return;
    let myRemain = G.progress.remaining + (G.phase === 'toPickup' || G.phase === 'pickup' ? G.order.dropDist : 0);
    if (G.phase === 'pickup') myRemain = G.order.dropDist;
    let ahead = 0;
    for (const r of traffic.riders) {
      if (r.place > 0) {
        ahead++;
        continue;
      }
      if (!r.wps || !r.wps.length) continue;
      let d = 0;
      let px = r.x,
        pz = r.z;
      for (let i = r.wpIdx; i < r.wps.length; i++) {
        d += Math.hypot(r.wps[i].x - px, r.wps[i].z - pz);
        px = r.wps[i].x;
        pz = r.wps[i].z;
      }
      if (r.phase === 'toPickup') d += G.order.dropDist;
      if (r.phase === 'pickup') d = G.order.dropDist + 12;
      if (d < myRemain) ahead++;
    }
    G.rank = clamp(ahead + 1, 1, 1 + traffic.riders.length);
  }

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
    el.garageStats.textContent = `완료 배달 ${save.deliveries}건 · 1위 ${save.wins}회 · 최고 순위 ${save.bestRank === 99 ? '-' : save.bestRank + '위'} · 최단 배달 ${save.bestFastest ? Math.round(save.bestFastest) + '초' : '-'}`;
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
          ${statBar('속도', v.top / 40)}
          ${statBar('가속', v.accel / 12)}
          ${statBar('조향', v.turn / 2.75)}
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
    if (el.startRecord) el.startRecord.textContent = save.deliveries > 0 ? `배달 ${save.deliveries}건 · 1위 ${save.wins}회` : '첫 배달을 기다리는 중';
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
    player.reset(-71.95, -66, 0);
    player.applyPreset(world.preset);
    G.phase = 'wait';
    G.time = 0;
    G.nextOfferAt = 1.4;
    G.paused = false;
    updateChips();
    updateHud();
    toast('왼손 조향 · 오른손 가속/브레이크 · 배차가 오면 수락!', '', 3600);
  }

  // ── 메인 틱 ────────────────────────────────────────────────────
  function tick(dt, input) {
    if (G.phase === 'title' || G.paused) return;
    G.time += dt;

    if (G.phase === 'wait' && G.time >= G.nextOfferAt) {
      makeOffer();
    }
    if (G.phase === 'offer') {
      updateOfferCard();
      if (G.time >= G.offer.expireAt) declineOffer(true);
    }

    // 플레이어 물리
    player.update(dt, input, G.time);

    // 내비 진행
    if ((G.phase === 'toPickup' || G.phase === 'toDrop') && G.route) {
      const s = player.state;
      G.progress = routeProgress(G.route, s.x, s.z, G.segIdx);
      G.segIdx = G.progress.segIdx;
      const poi = G.phase === 'toPickup' ? G.order.shop : G.order.drop;
      const dPoi = Math.hypot(s.x - poi.x, s.z - poi.z);
      if (G.phase === 'toPickup' && dPoi < PICKUP_RADIUS) startPickup();
      else if (G.phase === 'toDrop' && dPoi < DROP_RADIUS) finishDelivery();
    } else if (G.phase === 'pickup') {
      player.update(0, { steer: 0, throttle: 0, brake: 1 }, G.time);
      G.order.pickupTimer = (G.order.pickupTimer ?? PICKUP_TIME) - dt;
      const dPoi = Math.hypot(player.state.x - G.order.shop.x, player.state.z - G.order.shop.z);
      if (dPoi > PICKUP_RADIUS + 4.5) {
        G.phase = 'toPickup';
        toast('픽업이 취소됐어요 — 가게로 돌아오세요', '');
      } else if (G.order.pickupTimer <= 0) {
        completePickup();
      }
    }

    rankCalcCd -= dt;
    if (rankCalcCd <= 0) {
      rankCalcCd = 0.25;
      calcRank();
    }
    updateHud();
  }

  // ── 미니맵용 상태 ──────────────────────────────────────────────
  function getNavState() {
    const s = player.state;
    let target = null;
    if (G.order) {
      const poi = G.phase === 'toPickup' || G.phase === 'pickup' ? G.order.shop : G.order.drop;
      target = { x: poi.x, z: poi.z, kind: G.phase === 'toPickup' || G.phase === 'pickup' ? 'pickup' : 'drop' };
    }
    return {
      px: s.x,
      pz: s.z,
      heading: s.heading,
      speed: s.speed,
      route: G.route && G.phase !== 'pickup' ? G.route.poly : null,
      target,
      riders: traffic.getRiders(),
      lights: traffic.lights,
      time: G.time,
      active: G.phase !== 'title',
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
  if (el.presetBar) {
    el.presetBar.querySelectorAll('button').forEach((b) => {
      b.addEventListener('click', () => {
        audio.click();
        setPreset(b.dataset.preset);
      });
    });
  }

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
    getNavState,
    updateChips,
    refreshStartInfo,
    persist,
    get paused() {
      return G.paused;
    },
    get phase() {
      return G.phase;
    },
  };
}
