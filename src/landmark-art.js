// 랜드마크 전용 절차적 텍스처 — 실제 진주 랜드마크 외관 조사(사진·기사·공식자료)를 바탕으로
// 캔버스에 직접 그린 고해상도 파사드 아틀라스·브랜드 사인·구장 표면 텍스처.
// (실제 사진/로드뷰 이미지를 복사·번들하지 않는다 — 절차적 캔버스 드로잉만 사용)
import THREE from './three.js';
import { makeCanvas, canvasTexture, mulberry32 } from './util.js';

const KFONT = `'Pretendard Variable','Pretendard','Apple SD Gothic Neo','Malgun Gothic','Noto Sans KR',sans-serif`;

function half(src, w, h) {
  const { c, g } = makeCanvas(w, h);
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, 0, 0, w, h);
  return c;
}
function gridCells(cols, rows) {
  const out = [];
  for (let i = 0; i < cols * rows; i++) {
    const col = i % cols, row = Math.floor(i / cols);
    out.push({ u0: col / cols, v1: 1 - row / rows, u1: (col + 1) / cols, v0: 1 - (row + 1) / rows });
  }
  return out;
}
const rgb = (r, g, b) => `rgb(${Math.round(Math.max(0, Math.min(255, r)))},${Math.round(Math.max(0, Math.min(255, g)))},${Math.round(Math.max(0, Math.min(255, b)))})`;

// ── 랜드마크 파사드 아틀라스 (4×2, 셀 512px) ───────────────────────
// 0 LH 다이아그리드 유리  1 LH 저층부 커튼월 로비  2 KOEN 실버 패널+청유리 띠
// 3 KTL 커튼월+백색 핀    4 중진공 청유리+백색 루버   5 화강암+펀치창
// 6 청유리 커튼월+백색 패널  7 진주종합경기장 외벽(전체 높이 모듈)
// 8 진주화평교회 청록 커튼월  9 화평교회 브라운 루버  10 화평교회 회색 패널+세로 슬릿창  11 화평교회 장밋빛 화강암 타워
export function makeLmFacadeAtlas() {
  const CW = 512, CH = 512, COLS = 4, ROWS = 3;
  const { c, g } = makeCanvas(CW * COLS, CH * ROWS);
  const { c: ce, g: ge } = makeCanvas(CW * COLS, CH * ROWS);
  ge.fillStyle = '#000000';
  ge.fillRect(0, 0, CW * COLS, CH * ROWS);
  const rnd = mulberry32(778899);
  const xy = (i) => [(i % COLS) * CW, Math.floor(i / COLS) * CH];

  // 창 유리 발광 헬퍼: 셀 내부에 확률적으로 따뜻한 불 켜진 창
  const litPane = (px, py, pw, ph, warmP, coolP) => {
    const q = rnd();
    if (q < warmP) {
      ge.fillStyle = `rgba(255,214,150,${(0.5 + rnd() * 0.3).toFixed(2)})`;
      ge.fillRect(px + 2, py + 2, pw - 4, ph - 4);
    } else if (q < warmP + coolP) {
      ge.fillStyle = `rgba(190,226,252,${(0.35 + rnd() * 0.3).toFixed(2)})`;
      ge.fillRect(px + 2, py + 2, pw - 4, ph - 4);
    }
  };
  const clipCell = (i) => { g.save(); g.beginPath(); g.rect(xy(i)[0], xy(i)[1], CW, CH); g.clip(); };
  const unclip = () => g.restore();

  // ── 0. LH 다이아그리드 유리 (모듈 6.0m × 7.4m = 2층) ──────────────
  {
    const [x0, y0] = xy(0);
    clipCell(0);
    const gr = g.createLinearGradient(x0, y0, x0, y0 + CH);
    gr.addColorStop(0, rgb(108, 140, 172));
    gr.addColorStop(0.5, rgb(74, 106, 140));
    gr.addColorStop(1, rgb(44, 72, 104));
    g.fillStyle = gr;
    g.fillRect(x0, y0, CW, CH);
    // 유리 커튼월 그리드 (가로 4칸 × 세로 6줄)
    for (let r = 0; r < 6; r++) {
      for (let cI = 0; cI < 4; cI++) {
        const px = x0 + cI * 128, py = y0 + r * (CH / 6);
        const t = rnd() * 0.12;
        g.fillStyle = `rgba(${180 + t * 300},${205 + t * 220},${232 + t * 120},${(0.05 + rnd() * 0.13).toFixed(2)})`;
        g.fillRect(px + 3, py + 3, 122, CH / 6 - 6);
        litPane(x0 + cI * 128, y0 + r * (CH / 6), 128, CH / 6, 0.1, 0.12);
      }
    }
    // 층 슬래브 띠
    for (const yy of [0, CH / 2]) {
      g.fillStyle = rgb(226, 232, 238);
      g.fillRect(x0, y0 + yy, CW, 12);
      g.fillStyle = 'rgba(30,45,64,0.5)';
      g.fillRect(x0, y0 + yy + 12, CW, 5);
    }
    // 세로 먹줄
    g.fillStyle = 'rgba(190,206,222,0.45)';
    for (let cI = 0; cI <= 4; cI++) g.fillRect(x0 + cI * 128 - 2, y0, 4, CH);
    // 백색 알루미늄 다이아그리드 X 래티스 (전통 꽃살문 모티브)
    g.lineCap = 'butt';
    for (let k = -2; k <= 4; k++) {
      // ↘ 방향
      g.strokeStyle = 'rgba(20,34,52,0.55)';
      g.lineWidth = 27;
      g.beginPath();
      g.moveTo(x0 + k * 256 - 13, y0 + 13);
      g.lineTo(x0 + k * 256 + 269, y0 + CH + 13);
      g.stroke();
      g.strokeStyle = rgb(240, 244, 248);
      g.lineWidth = 22;
      g.beginPath();
      g.moveTo(x0 + k * 256 - 13, y0 + 13);
      g.lineTo(x0 + k * 256 + 269, y0 + CH + 13);
      g.stroke();
      g.strokeStyle = 'rgba(255,255,255,0.85)';
      g.lineWidth = 5;
      g.beginPath();
      g.moveTo(x0 + k * 256 - 18, y0 + 16);
      g.lineTo(x0 + k * 256 + 264, y0 + CH + 16);
      g.stroke();
      // ↙ 방향
      g.strokeStyle = 'rgba(20,34,52,0.55)';
      g.lineWidth = 27;
      g.beginPath();
      g.moveTo(x0 + k * 256 + 13, y0 + 13);
      g.lineTo(x0 + k * 256 - 269, y0 + CH + 13);
      g.stroke();
      g.strokeStyle = rgb(232, 237, 242);
      g.lineWidth = 22;
      g.beginPath();
      g.moveTo(x0 + k * 256 + 13, y0 + 13);
      g.lineTo(x0 + k * 256 - 269, y0 + CH + 13);
      g.stroke();
    }
    // 다이아몬드 교차점 절점
    g.fillStyle = rgb(208, 216, 224);
    for (const px of [0, 256, 512]) {
      for (const py of [0, 256, 512]) {
        g.beginPath();
        g.ellipse(x0 + px, y0 + py, 18, 18, 0, 0, Math.PI * 2);
        g.fill();
      }
    }
    unclip();
  }

  // ── 1. LH 저층부 커튼월 로비 (모듈 8m × 7.6m = 2층) ──────────────
  {
    const [x0, y0] = xy(1);
    clipCell(1);
    const gr = g.createLinearGradient(x0, y0, x0, y0 + CH);
    gr.addColorStop(0, rgb(206, 224, 238));
    gr.addColorStop(0.45, rgb(146, 178, 204));
    gr.addColorStop(1, rgb(72, 102, 130));
    g.fillStyle = gr;
    g.fillRect(x0, y0, CW, CH);
    // 내부 조명·바닥 반사
    const rg = g.createLinearGradient(x0, y0 + 190, x0, y0 + CH);
    rg.addColorStop(0, 'rgba(255,236,198,0)');
    rg.addColorStop(0.5, 'rgba(255,230,186,0.34)');
    rg.addColorStop(1, 'rgba(255,222,170,0.5)');
    g.fillStyle = rg;
    g.fillRect(x0, y0 + 190, CW, CH - 190);
    ge.fillStyle = 'rgba(255,224,170,0.34)';
    ge.fillRect(x0, y0 + 256, CW, 256);
    // 상단 화이트 메탈 밴드
    g.fillStyle = rgb(236, 240, 244);
    g.fillRect(x0, y0, CW, 46);
    g.fillStyle = 'rgba(40,56,74,0.4)';
    g.fillRect(x0, y0 + 46, CW, 8);
    // 층간 슬래브
    g.fillStyle = rgb(228, 234, 240);
    g.fillRect(x0, y0 + 250, CW, 14);
    g.fillStyle = 'rgba(30,46,64,0.42)';
    g.fillRect(x0, y0 + 264, CW, 6);
    // 세로 멀리언
    for (let cI = 0; cI <= 64; cI += 64) {
      g.fillStyle = rgb(244, 247, 250);
      g.fillRect(x0 + cI - 3, y0 + 50, 6, CH - 50);
      g.fillStyle = 'rgba(30,44,60,0.35)';
      g.fillRect(x0 + cI + 3, y0 + 50, 2, CH - 50);
      ge.fillStyle = '#000';
      ge.fillRect(x0 / 2 + cI / 2 - 1, y0 / 2 + 25, 3, CH / 2 - 25);
    }
    // 유리 반사 사선
    g.fillStyle = 'rgba(255,255,255,0.14)';
    g.beginPath();
    g.moveTo(x0 + 20, y0 + CH); g.lineTo(x0 + 190, y0 + 56); g.lineTo(x0 + 246, y0 + 56); g.lineTo(x0 + 76, y0 + CH);
    g.closePath(); g.fill();
    unclip();
  }

  // ── 2. KOEN 실버 패널 + 청유리 띠 (모듈 4.5m × 4.2m = 1층) ────────
  {
    const [x0, y0] = xy(2);
    clipCell(2);
    // 상단(셀 위쪽) = 실버 패널 55%, 하단 = 청유리 띠?  캔버스 위 = 건물 위.
    // 실제: 층마다 은색 패널 띠 + 짙은 청색 유리 띠교차 → 위쪽 48% 유리 띠, 아래 52% 실버 패널
    const gh = Math.round(CH * 0.46);
    const gr = g.createLinearGradient(x0, y0, x0, y0 + gh);
    gr.addColorStop(0, rgb(58, 96, 138));
    gr.addColorStop(0.55, rgb(34, 66, 104));
    gr.addColorStop(1, rgb(20, 42, 72));
    g.fillStyle = gr;
    g.fillRect(x0, y0, CW, gh);
    for (let cI = 0; cI < 8; cI++) {
      const px = x0 + cI * 64;
      g.fillStyle = `rgba(150,196,236,${(0.04 + rnd() * 0.12).toFixed(2)})`;
      g.fillRect(px + 3, y0 + 6, 58, gh - 12);
      ge.fillStyle = rnd() < 0.22 ? `rgba(255,216,156,${(0.25 + rnd() * 0.3).toFixed(2)})` : '#000';
      ge.fillRect(x0 / 2 + cI * 32 + 2, y0 / 2 + 4, 28, gh / 2 - 8);
    }
    // 유리 띠 다크 프레임
    g.fillStyle = rgb(46, 54, 64);
    g.fillRect(x0, y0, CW, 10);
    g.fillRect(x0, y0 + gh - 8, CW, 8);
    for (let cI = 0; cI <= 8; cI++) g.fillRect(x0 + cI * 64 - 3, y0, 6, gh);
    ge.fillStyle = '#000';
    for (let cI = 0; cI <= 8; cI++) ge.fillRect(x0 / 2 + cI * 32 - 2, y0 / 2, 4, gh / 2);
    ge.fillRect(x0 / 2, y0 / 2, CW / 2, 6);
    ge.fillRect(x0 / 2, y0 / 2 + gh / 2 - 5, CW / 2, 5);
    // 실버 익조틱 패널 (금속 광택 + 패널 줄눈)
    const sg = g.createLinearGradient(x0, y0 + gh, x0 + CW, y0 + CH);
    sg.addColorStop(0, rgb(214, 218, 222));
    sg.addColorStop(0.5, rgb(188, 194, 200));
    sg.addColorStop(1, rgb(168, 175, 183));
    g.fillStyle = sg;
    g.fillRect(x0, y0 + gh, CW, CH - gh);
    g.fillStyle = 'rgba(255,255,255,0.25)';
    g.fillRect(x0, y0 + gh + 2, CW, 5);
    g.fillStyle = 'rgba(60,68,78,0.28)';
    for (let cI = 0; cI <= 4; cI++) g.fillRect(x0 + cI * 128 - 2, y0 + gh, 4, CH - gh);
    for (let yy = gh + 44; yy < CH; yy += 44) g.fillRect(x0, y0 + yy, CW, 3);
    g.fillStyle = 'rgba(255,255,255,0.3)';
    for (let yy = gh + 47; yy < CH; yy += 44) g.fillRect(x0, y0 + yy, CW, 2);
    // 미세 세로 스트라이프 (패널 주름)
    g.fillStyle = 'rgba(255,255,255,0.06)';
    for (let cI = 0; cI < CW; cI += 8) g.fillRect(x0 + cI, y0 + gh, 2, CH - gh);
    unclip();
  }

  // ── 3. KTL 커튼월 + 백색 수직 핀 (모듈 4.4m × 4.4m = 1층) ─────────
  {
    const [x0, y0] = xy(3);
    clipCell(3);
    const gr = g.createLinearGradient(x0, y0, x0 + CW, y0 + CH);
    gr.addColorStop(0, rgb(120, 158, 176));
    gr.addColorStop(0.5, rgb(78, 118, 140));
    gr.addColorStop(1, rgb(52, 86, 108));
    g.fillStyle = gr;
    g.fillRect(x0, y0, CW, CH);
    for (let r = 0; r < 4; r++) {
      for (let cI = 0; cI < 8; cI++) {
        const px = x0 + cI * 64, py = y0 + r * 128;
        g.fillStyle = `rgba(210,236,246,${(0.03 + rnd() * 0.11).toFixed(2)})`;
        g.fillRect(px + 2, py + 2, 60, 124);
        litPane(px, py, 64, 128, 0.08, 0.14);
      }
    }
    // 백색 스팬드럴 띠 (상단)
    g.fillStyle = rgb(236, 240, 242);
    g.fillRect(x0, y0, CW, 40);
    g.fillStyle = 'rgba(30,48,62,0.42)';
    g.fillRect(x0, y0 + 40, CW, 7);
    // 가로 먹줄
    g.fillStyle = 'rgba(228,236,240,0.72)';
    for (let r = 1; r < 4; r++) g.fillRect(x0, y0 + r * 128 - 3, CW, 6);
    // 백색 수직 알루미늄 핀 (2개)
    for (const px of [86, 342]) {
      g.fillStyle = 'rgba(20,34,46,0.4)';
      g.fillRect(x0 + px + 18, y0 + 46, 10, CH - 46);
      g.fillStyle = rgb(244, 247, 249);
      g.fillRect(x0 + px - 12, y0, 30, CH);
      g.fillStyle = 'rgba(255,255,255,0.8)';
      g.fillRect(x0 + px - 12, y0, 8, CH);
      g.fillStyle = 'rgba(120,136,148,0.5)';
      g.fillRect(x0 + px + 14, y0, 4, CH);
    }
    ge.fillStyle = '#000';
    for (const px of [86, 342]) ge.fillRect(x0 / 2 + px / 2 - 6, y0 / 2, 15, CH / 2);
    ge.fillRect(x0 / 2, y0 / 2, CW / 2, 20);
    unclip();
  }

  // ── 4. 중진공 청유리 + 백색 루버 띠 (모듈 5m × 4.3m = 1층) ────────
  {
    const [x0, y0] = xy(4);
    clipCell(4);
    const gh = Math.round(CH * 0.54);
    const gr = g.createLinearGradient(x0, y0, x0, y0 + gh);
    gr.addColorStop(0, rgb(44, 104, 168));
    gr.addColorStop(0.5, rgb(30, 76, 132));
    gr.addColorStop(1, rgb(18, 48, 92));
    g.fillStyle = gr;
    g.fillRect(x0, y0, CW, gh);
    for (let cI = 0; cI < 8; cI++) {
      const px = x0 + cI * 64;
      g.fillStyle = `rgba(170,214,250,${(0.05 + rnd() * 0.14).toFixed(2)})`;
      g.fillRect(px + 3, y0 + 5, 58, gh - 10);
      ge.fillStyle = rnd() < 0.2 ? `rgba(255,220,160,${(0.25 + rnd() * 0.3).toFixed(2)})` : '#000';
      ge.fillRect(x0 / 2 + cI * 32 + 2, y0 / 2 + 3, 28, gh / 2 - 6);
    }
    g.fillStyle = rgb(64, 76, 92);
    for (let cI = 0; cI <= 8; cI++) g.fillRect(x0 + cI * 64 - 2, y0, 4, gh);
    g.fillRect(x0, y0 + gh - 6, CW, 6);
    g.fillRect(x0, y0, CW, 6);
    // 백색 루버 띠 (아래)
    g.fillStyle = rgb(234, 238, 241);
    g.fillRect(x0, y0 + gh, CW, CH - gh);
    g.fillStyle = 'rgba(70,86,102,0.42)';
    for (let yy = gh + 6; yy < CH; yy += 12) g.fillRect(x0, y0 + yy, CW, 4);
    g.fillStyle = 'rgba(255,255,255,0.5)';
    for (let yy = gh + 10; yy < CH; yy += 12) g.fillRect(x0, y0 + yy, CW, 2);
    g.fillStyle = 'rgba(120,130,142,0.5)';
    for (let cI = 0; cI <= 5; cI++) g.fillRect(x0 + cI * 102.4 - 2, y0 + gh, 4, CH - gh);
    unclip();
  }

  // ── 5. 화강암 + 펀치창 (모듈 3.2m × 3.75m = 1층, 색은 버텍스 틴트) ─
  {
    const [x0, y0] = xy(5);
    clipCell(5);
    g.fillStyle = rgb(232, 230, 224);
    g.fillRect(x0, y0, CW, CH);
    // 석재 패널 줄눈
    for (let yy = 0; yy <= CH; yy += 64) {
      g.fillStyle = 'rgba(96,90,80,0.25)';
      g.fillRect(x0, y0 + yy, CW, 4);
      g.fillStyle = 'rgba(255,255,255,0.35)';
      g.fillRect(x0, y0 + yy + 4, CW, 3);
    }
    for (let xx = 0; xx <= CW; xx += 128) {
      g.fillStyle = 'rgba(96,90,80,0.2)';
      g.fillRect(x0 + xx - 2, y0, 4, CH);
    }
    // 미세 얼룩
    for (let k = 0; k < 260; k++) {
      g.fillStyle = `rgba(${rnd() < 0.5 ? '90,84,74' : '255,255,255'},${(0.03 + rnd() * 0.05).toFixed(2)})`;
      g.fillRect(x0 + rnd() * CW, y0 + rnd() * CH, 2 + rnd() * 14, 1 + rnd() * 2);
    }
    // 펀치창 (중앙)
    const wx0 = x0 + 116, wy0 = y0 + 96, ww = 280, wh = 256;
    g.fillStyle = rgb(72, 78, 86);
    g.fillRect(wx0 - 12, wy0 - 12, ww + 24, wh + 24);
    const wg = g.createLinearGradient(wx0, wy0, wx0 + ww, wy0 + wh);
    wg.addColorStop(0, rgb(112, 150, 186));
    wg.addColorStop(0.55, rgb(64, 100, 138));
    wg.addColorStop(1, rgb(38, 66, 98));
    g.fillStyle = wg;
    g.fillRect(wx0, wy0, ww, wh);
    // 창틀 (2분할)
    g.fillStyle = rgb(70, 76, 84);
    g.fillRect(wx0 + ww / 2 - 5, wy0, 10, wh);
    g.fillRect(wx0, wy0 + wh * 0.34, ww, 7);
    g.fillStyle = 'rgba(255,255,255,0.2)';
    g.beginPath();
    g.moveTo(wx0 + 14, wy0 + wh); g.lineTo(wx0 + 150, wy0); g.lineTo(wx0 + 205, wy0); g.lineTo(wx0 + 69, wy0 + wh);
    g.closePath(); g.fill();
    // 챙김(창 아래 그림자)
    g.fillStyle = 'rgba(60,56,50,0.35)';
    g.fillRect(wx0 - 14, wy0 + wh + 12, ww + 28, 8);
    // 발광
    ge.fillStyle = rnd() < 0.5 ? 'rgba(255,220,160,0.3)' : 'rgba(190,224,250,0.22)';
    ge.fillRect(wx0 / 2, wy0 / 2, ww / 2, wh / 2);
    ge.fillStyle = '#000';
    ge.fillRect((wx0 + ww / 2) / 2 - 2, wy0 / 2, 4, wh / 2);
    unclip();
  }

  // ── 6. 청유리 커튼월 + 백색 패널 핀 (모듈 4.2m × 4.3m = 1층) ──────
  {
    const [x0, y0] = xy(6);
    clipCell(6);
    const gr = g.createLinearGradient(x0, y0, x0 + CW, y0 + CH);
    gr.addColorStop(0, rgb(134, 174, 204));
    gr.addColorStop(0.5, rgb(84, 126, 162));
    gr.addColorStop(1, rgb(48, 82, 116));
    g.fillStyle = gr;
    g.fillRect(x0, y0, CW, CH);
    for (let r = 0; r < 4; r++) {
      for (let cI = 0; cI < 6; cI++) {
        const px = x0 + cI * 80, py = y0 + r * 128;
        g.fillStyle = `rgba(220,240,255,${(0.03 + rnd() * 0.12).toFixed(2)})`;
        g.fillRect(px + 2, py + 2, 76, 124);
        litPane(px, py, 80, 128, 0.08, 0.16);
      }
    }
    g.fillStyle = rgb(60, 72, 86);
    for (let r = 0; r <= 4; r++) g.fillRect(x0, y0 + r * 128 - 3, CW, 6);
    for (let cI = 0; cI <= 6; cI++) g.fillRect(x0 + cI * 80 - 2, y0, 4, CH);
    // 백색 패널 필 (오른쪽 1/3)
    g.fillStyle = rgb(240, 243, 246);
    g.fillRect(x0 + 336, y0, 176, CH);
    g.fillStyle = 'rgba(40,58,76,0.42)';
    g.fillRect(x0 + 328, y0, 10, CH);
    g.fillStyle = 'rgba(120,134,148,0.55)';
    g.fillRect(x0 + 336, y0 + 124, 176, 6);
    g.fillRect(x0 + 424, y0, 4, CH);
    g.fillStyle = 'rgba(255,255,255,0.65)';
    g.fillRect(x0 + 340, y0, 8, CH);
    // 창틀 점검
    ge.fillStyle = '#000';
    ge.fillRect(x0 / 2 + 164, y0 / 2, 6, CH / 2);
    ge.fillRect(x0 / 2 + 168, y0 / 2, 88, CH / 2);
    for (let r = 0; r <= 4; r++) ge.fillRect(x0 / 2, y0 / 2 + r * 64 - 2, CW / 2, 4);
    unclip();
  }

  // ── 7. 진주종합경기장 외벽 전체 높이 모듈 (9.8m × 23m) ───────────
  //  캔버스 위 = 외벽 상단(23m). 아래로 갈수록 지면.
  {
    const [x0, y0] = xy(7);
    clipCell(7);
    g.fillStyle = rgb(216, 208, 192);
    g.fillRect(x0, y0, CW, CH);
    const yOf = (h) => y0 + (1 - h / 23) * CH; // h: 지면 기준 높이(m)
    // 상단 파라펫 띠 23~21m
    g.fillStyle = rgb(232, 226, 213);
    g.fillRect(x0, yOf(23), CW, yOf(21) - yOf(23));
    g.fillStyle = 'rgba(70,62,52,0.35)';
    g.fillRect(x0, yOf(21), CW, 5);
    // 21~17m: 베이지 패널 + 가는 루버 창
    g.fillStyle = rgb(214, 206, 189);
    g.fillRect(x0, yOf(21), CW, yOf(17) - yOf(21));
    for (let k = 0; k < 3; k++) {
      g.fillStyle = rgb(56, 66, 78);
      g.fillRect(x0 + 26, yOf(20.3 - k * 1.25), CW - 52, 12);
      g.fillStyle = 'rgba(150,176,200,0.4)';
      g.fillRect(x0 + 26, yOf(20.3 - k * 1.25) + 2, CW - 52, 3);
    }
    // 17~16m 어두운 이음띠
    g.fillStyle = 'rgba(60,54,46,0.5)';
    g.fillRect(x0, yOf(16.6), CW, 8);
    // 16.4~8.6m: 외벽 패널 + 3줄 좁은 띠창
    g.fillStyle = rgb(220, 213, 197);
    g.fillRect(x0, yOf(16.4), CW, yOf(8.6) - yOf(16.4));
    for (let k = 0; k < 3; k++) {
      const yy = yOf(15.1 - k * 2.5);
      g.fillStyle = rgb(52, 62, 74);
      g.fillRect(x0 + 14, yy, CW - 28, 18);
      g.fillStyle = 'rgba(146,176,202,0.35)';
      g.fillRect(x0 + 14, yy + 2, CW - 28, 4);
      ge.fillStyle = 'rgba(255,214,150,0.14)';
      ge.fillRect(x0 / 2 + 7, y0 / 2 + ((1 - (15.1 - k * 2.5) / 23) * CH) / 2 + 1, CW / 2 - 14, 8);
    }
    // 세로 줄눈
    g.fillStyle = 'rgba(96,88,76,0.3)';
    for (let cI = 0; cI <= 4; cI++) g.fillRect(x0 + cI * 128 - 2, yOf(21), 4, yOf(8.6) - yOf(21));
    // 8.6~8.0m 캐노피 그림자
    g.fillStyle = 'rgba(40,36,30,0.55)';
    g.fillRect(x0, yOf(8.6), CW, yOf(8.0) - yOf(8.6));
    // 8.0~2.2m: 대형 글레이징 + 콘크리트 피어
    const gy0 = yOf(8.0), gy1 = yOf(2.2);
    const gg = g.createLinearGradient(x0, gy0, x0, gy1);
    gg.addColorStop(0, rgb(36, 54, 72));
    gg.addColorStop(0.5, rgb(52, 78, 100));
    gg.addColorStop(1, rgb(30, 44, 60));
    g.fillStyle = gg;
    g.fillRect(x0, gy0, CW, gy1 - gy0);
    // 내부 조명 점
    for (let k = 0; k < 6; k++) {
      g.fillStyle = 'rgba(255,214,150,0.16)';
      g.fillRect(x0 + 30 + k * 82, gy0 + 34, 44, gy1 - gy0 - 70);
    }
    ge.fillStyle = 'rgba(255,216,156,0.34)';
    ge.fillRect(x0 / 2 + 8, (gy0 + 20) / 2, CW / 2 - 16, (gy1 - 34) / 2);
    // 피어 (102px 간격)
    for (let cI = 0; cI <= 5; cI++) {
      const px = x0 + cI * 102.4 - 13;
      g.fillStyle = rgb(226, 220, 206);
      g.fillRect(px, gy0, 26, gy1 - gy0);
      g.fillStyle = 'rgba(60,54,46,0.35)';
      g.fillRect(px + 26, gy0, 3, gy1 - gy0);
      ge.fillStyle = '#000';
      ge.fillRect((x0 / 2) + cI * 51.2 - 8, gy0 / 2, 16, (gy1 - gy0) / 2);
    }
    // 유리 가로 먹줄
    g.fillStyle = 'rgba(170,190,206,0.35)';
    g.fillRect(x0, (gy0 + gy1) / 2, CW, 4);
    // 2.2~0m: 콘크리트 기단
    g.fillStyle = rgb(202, 195, 180);
    g.fillRect(x0, yOf(2.2), CW, yOf(0) - yOf(2.2));
    g.fillStyle = 'rgba(70,62,52,0.4)';
    g.fillRect(x0, yOf(2.2), CW, 6);
    g.fillStyle = 'rgba(108,98,84,0.34)';
    for (let cI = 0; cI <= 8; cI++) g.fillRect(x0 + cI * 64 - 2, yOf(2.2), 4, yOf(0) - yOf(2.2));
    // 전체 얼룩
    for (let k = 0; k < 220; k++) {
      g.fillStyle = `rgba(${rnd() < 0.5 ? '84,76,64' : '255,252,244'},${(0.025 + rnd() * 0.04).toFixed(2)})`;
      g.fillRect(x0 + rnd() * CW, y0 + rnd() * CH, 2 + rnd() * 12, 1 + rnd() * 2);
    }
    unclip();
  }

  // ── 8. 진주화평교회 유리 커튼월 (모듈 2.1m × 4.2m) — 하늘을 반사하는 청록 유리 + 백색 멀리언 ──
  {
    const [x0, y0] = xy(8);
    clipCell(8);
    const gr = g.createLinearGradient(x0, y0, x0, y0 + CH);
    gr.addColorStop(0, rgb(148, 198, 218));
    gr.addColorStop(0.42, rgb(88, 152, 184));
    gr.addColorStop(1, rgb(34, 82, 118));
    g.fillStyle = gr;
    g.fillRect(x0, y0, CW, CH);
    // 큰 유리 2짝 (세로 멀리언은 흰 알루미늄)
    for (let cI = 0; cI < 2; cI++) {
      const px = x0 + cI * 256;
      const pg = g.createLinearGradient(px, y0 + 18, px + 240, y0 + CH - 18);
      pg.addColorStop(0, 'rgba(210,238,246,0.34)');
      pg.addColorStop(0.45, 'rgba(120,176,198,0.12)');
      pg.addColorStop(1, 'rgba(20,58,90,0.28)');
      g.fillStyle = pg;
      g.fillRect(px + 14, y0 + 18, 228, CH - 36);
      // 사선 반사
      g.fillStyle = 'rgba(232,248,252,0.12)';
      g.beginPath();
      g.moveTo(px + 30, y0 + CH); g.lineTo(px + 120, y0 + 18); g.lineTo(px + 176, y0 + 18); g.lineTo(px + 86, y0 + CH);
      g.closePath(); g.fill();
      litPane(px + 14, y0 + 18, 228, CH - 36, 0.08, 0.1);
    }
    // 백색 멀리언·가로대
    g.fillStyle = rgb(234, 240, 244);
    for (const mx of [0, 244, 500]) g.fillRect(x0 + mx, y0, 12, CH);
    g.fillRect(x0, y0, CW, 16);
    g.fillRect(x0, y0 + CH - 18, CW, 18);
    g.fillStyle = 'rgba(30, 54, 78, 0.4)';
    for (const mx of [0, 244, 500]) g.fillRect(x0 + mx + 12, y0, 3, CH);
    g.fillRect(x0, y0 + 16, CW, 3);
    unclip();
  }

  // ── 9. 진주화평교회 브라운 루버 (가로 슬랫 띠) ──────────────────
  {
    const [x0, y0] = xy(9);
    clipCell(9);
    g.fillStyle = rgb(54, 33, 25);
    g.fillRect(x0, y0, CW, CH);
    for (let k = 0; k < 24; k++) {
      const sy = y0 + k * (CH / 24);
      const hgt = CH / 24 - 4;
      const sg = g.createLinearGradient(x0, sy, x0, sy + hgt);
      sg.addColorStop(0, rgb(158, 103, 78));
      sg.addColorStop(0.45, rgb(122, 75, 56));
      sg.addColorStop(1, rgb(74, 43, 31));
      g.fillStyle = sg;
      g.fillRect(x0, sy, CW, hgt);
      g.fillStyle = 'rgba(230, 170, 132, 0.22)';
      g.fillRect(x0, sy, CW, 2);
      g.fillStyle = 'rgba(18, 10, 7, 0.55)';
      g.fillRect(x0, sy + hgt, CW, 4);
    }
    // 양쪽 세로 프레임
    g.fillStyle = rgb(48, 29, 22);
    g.fillRect(x0, y0, 16, CH);
    g.fillRect(x0 + CW - 16, y0, 16, CH);
    g.fillStyle = 'rgba(190, 128, 98, 0.4)';
    g.fillRect(x0 + 16, y0, 3, CH);
    g.fillRect(x0 + CW - 19, y0, 3, CH);
    unclip();
  }

  // ── 10. 진주화평교회 회색 패널 + 세로 슬릿창 (모듈 3.0m × 3.4m) ──
  {
    const [x0, y0] = xy(10);
    clipCell(10);
    const gr = g.createLinearGradient(x0, y0, x0 + CW, y0 + CH);
    gr.addColorStop(0, rgb(212, 211, 206));
    gr.addColorStop(0.5, rgb(198, 197, 192));
    gr.addColorStop(1, rgb(184, 183, 178));
    g.fillStyle = gr;
    g.fillRect(x0, y0, CW, CH);
    // 패널 줄눈 (가로 2장·세로 2장)
    g.fillStyle = 'rgba(116, 116, 112, 0.45)';
    g.fillRect(x0, y0 + 254, CW, 5);
    g.fillRect(x0 + 254, y0, 4, CH);
    g.fillStyle = 'rgba(250, 250, 246, 0.35)';
    g.fillRect(x0, y0 + 259, CW, 2);
    g.fillRect(x0 + 258, y0, 2, CH);
    // 미세한 석재 입자
    for (let k = 0; k < 180; k++) {
      g.fillStyle = `rgba(${rnd() < 0.5 ? '120,120,116' : '245,245,240'},${(0.03 + rnd() * 0.05).toFixed(2)})`;
      g.fillRect(x0 + rnd() * CW, y0 + rnd() * CH, 1 + rnd() * 5, 1 + rnd() * 2);
    }
    // 좁은 세로 슬릿창 (가운데)
    const sx = x0 + 226, sw = 60, sy = y0 + 30, sh = CH - 60;
    g.fillStyle = rgb(228, 228, 224);
    g.fillRect(sx - 8, sy - 8, sw + 16, sh + 16);
    const wg = g.createLinearGradient(sx, sy, sx + sw, sy + sh);
    wg.addColorStop(0, rgb(112, 152, 188));
    wg.addColorStop(0.5, rgb(46, 78, 112));
    wg.addColorStop(1, rgb(24, 44, 70));
    g.fillStyle = wg;
    g.fillRect(sx, sy, sw, sh);
    g.fillStyle = 'rgba(218, 238, 250, 0.28)';
    g.beginPath();
    g.moveTo(sx + 4, sy + sh * 0.6); g.lineTo(sx + sw * 0.58, sy + 4); g.lineTo(sx + sw * 0.82, sy + 4); g.lineTo(sx + 4, sy + sh * 0.84);
    g.closePath(); g.fill();
    g.fillStyle = 'rgba(16, 26, 42, 0.75)';
    g.fillRect(sx, sy + sh * 0.48, sw, 5);
    g.strokeStyle = 'rgba(40, 44, 48, 0.55)';
    g.lineWidth = 4;
    g.strokeRect(x0 + 2, y0 + 2, CW - 4, CH - 4);
    unclip();
  }

  // ── 11. 진주화평교회 장밋빛 화강암 타워 (모듈 2.7m × 4.2m) + 세로 유리창 ──
  {
    const [x0, y0] = xy(11);
    clipCell(11);
    g.fillStyle = rgb(166, 126, 112);
    g.fillRect(x0, y0, CW, CH);
    // 큰 석재 판넬 (2×2) 결
    for (let r = 0; r < 2; r++) {
      for (let cI = 0; cI < 2; cI++) {
        const px = x0 + cI * 256, py = y0 + r * 256;
        const t = 0.94 + rnd() * 0.12;
        g.fillStyle = rgb(166 * t, 126 * t, 112 * t);
        g.fillRect(px + 3, py + 3, 250, 250);
      }
    }
    // 석재 무늬
    for (let k = 0; k < 260; k++) {
      g.fillStyle = `rgba(${rnd() < 0.5 ? '86,58,50' : '224,190,174'},${(0.03 + rnd() * 0.06).toFixed(2)})`;
      g.fillRect(x0 + rnd() * CW, y0 + rnd() * CH, 1 + rnd() * 7, 1 + rnd() * 3);
    }
    // 가로·세로 줄눈
    g.fillStyle = 'rgba(92, 64, 56, 0.55)';
    g.fillRect(x0, y0 + 254, CW, 5);
    g.fillRect(x0 + 254, y0, 4, CH);
    g.fillStyle = 'rgba(232, 198, 182, 0.32)';
    g.fillRect(x0, y0 + 259, CW, 2);
    g.fillRect(x0 + 258, y0, 2, CH);
    // 좁은 세로 창 (오른쪽) — 하늘색 유리
    const sx = x0 + 404, sw = 66, sy = y0 + 26, sh = CH - 52;
    g.fillStyle = rgb(210, 196, 186);
    g.fillRect(sx - 8, sy - 8, sw + 16, sh + 16);
    const wg = g.createLinearGradient(sx, sy, sx + sw, sy + sh);
    wg.addColorStop(0, rgb(126, 168, 206));
    wg.addColorStop(0.55, rgb(48, 86, 126));
    wg.addColorStop(1, rgb(26, 48, 78));
    g.fillStyle = wg;
    g.fillRect(sx, sy, sw, sh);
    g.fillStyle = 'rgba(222, 240, 252, 0.3)';
    g.beginPath();
    g.moveTo(sx + 4, sy + sh * 0.58); g.lineTo(sx + sw * 0.66, sy + 4); g.lineTo(sx + sw * 0.88, sy + 4); g.lineTo(sx + 4, sy + sh * 0.8);
    g.closePath(); g.fill();
    g.fillStyle = 'rgba(20, 28, 42, 0.7)';
    g.fillRect(sx, sy, sw, 5);
    g.fillRect(sx, sy + sh * 0.5, sw, 4);
    // 발광(밤) — 창 유리에 옅은 하늘빛
    ge.fillStyle = 'rgba(120, 182, 236, 0.28)';
    ge.fillRect(sx, sy, sw, sh);
    unclip();
  }

  const cells = gridCells(COLS, ROWS);
  return {
    tex: canvasTexture(c, { aniso: 8 }),
    emis: canvasTexture(half(ce, (CW * COLS) / 2, (CH * ROWS) / 2), { aniso: 4 }),
    cells,
  };
}

// ── 브랜드 사인 아틀라스 (투명 배경 4×3, 512×128) ─────────────────
// 0 LH 로고  1 한국토지주택공사  2 KOEN 한국남동발전  3 ktl 한국산업기술시험원
// 4 중소벤처기업진흥공단  5 진주종합경기장  6 JINJU STADIUM  7 LH 한국토지주택공사(현판)
// 8 진주화평교회
export function makeBrandAtlas() {
  const CW = 512, CH = 128, COLS = 4, ROWS = 3;
  const { c, g } = makeCanvas(CW * COLS, CH * ROWS);
  g.clearRect(0, 0, CW * COLS, CH * ROWS);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const xy = (i) => [(i % COLS) * CW, Math.floor(i / COLS) * CH];
  // 0: LH 로고 (파랑 LH + 라임 잎 심볼)
  {
    const [x0, y0] = xy(0);
    g.save();
    g.fillStyle = '#b6d431';
    g.beginPath();
    g.ellipse(x0 + 118, y0 + 52, 40, 30, -0.35, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#8fbf24';
    g.beginPath();
    g.ellipse(x0 + 168, y0 + 44, 30, 24, -0.35, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#0b4ea2';
    g.font = `900 84px ${KFONT}`;
    g.fillText('LH', x0 + 256, y0 + 70);
    g.restore();
  }
  // 1: 한국토지주택공사 (흰 글자)
  {
    const [x0, y0] = xy(1);
    g.font = `900 66px ${KFONT}`;
    g.fillStyle = '#ffffff';
    g.fillText('한국토지주택공사', x0 + CW / 2, y0 + CH / 2 + 4);
  }
  // 2: KOEN 한국남동발전
  {
    const [x0, y0] = xy(2);
    g.font = `900 64px ${KFONT}`;
    g.fillStyle = '#0b57c9';
    g.fillText('KOEN', x0 + 138, y0 + CH / 2 + 4);
    g.font = `900 46px ${KFONT}`;
    g.fillStyle = '#17324f';
    g.fillText('한국남동발전', x0 + 390, y0 + CH / 2 + 4);
  }
  // 3: ktl 한국산업기술시험원
  {
    const [x0, y0] = xy(3);
    g.font = `900 70px ${KFONT}`;
    g.fillStyle = '#e8452c';
    g.fillText('ktl', x0 + 96, y0 + CH / 2 + 6);
    g.font = `900 44px ${KFONT}`;
    g.fillStyle = '#ffffff';
    g.fillText('한국산업기술시험원', x0 + 336, y0 + CH / 2 + 4);
  }
  // 4: 중소벤처기업진흥공단
  {
    const [x0, y0] = xy(4);
    g.font = `900 58px ${KFONT}`;
    g.fillStyle = '#123c7a';
    g.fillText('중소벤처기업진흥공단', x0 + CW / 2, y0 + CH / 2 + 4);
  }
  // 5: 진주종합경기장
  {
    const [x0, y0] = xy(5);
    // 왼쪽 이웃 셀(4: 중진공) 글자가 넘어온 부분을 지우고 이 셀만 그린다
    g.clearRect(x0, y0, CW, CH);
    // 78px이면 546px로 셀 폭(512px)을 넘어 양끝 글자가 잘리므로 64px(448px)로 맞춘다
    g.font = `900 64px ${KFONT}`;
    g.fillStyle = '#ffffff';
    g.fillText('진주종합경기장', x0 + CW / 2, y0 + CH / 2 + 4);
  }
  // 6: JINJU STADIUM
  {
    const [x0, y0] = xy(6);
    // 66px이면 513px로 셀 폭을 넘으므로 58px(451px)로 맞춘다
    g.font = `800 58px ${KFONT}`;
    g.fillStyle = '#ffffff';
    g.fillText('JINJU STADIUM', x0 + CW / 2, y0 + CH / 2 + 4);
  }
  // 7: LH 한국토지주택공사 (현판)
  {
    const [x0, y0] = xy(7);
    g.fillStyle = '#b6d431';
    g.beginPath();
    g.ellipse(x0 + 70, y0 + 52, 24, 18, -0.35, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#8fbf24';
    g.beginPath();
    g.ellipse(x0 + 100, y0 + 46, 18, 14, -0.35, 0, Math.PI * 2);
    g.fill();
    g.font = `900 62px ${KFONT}`;
    g.fillStyle = '#ffffff';
    g.textAlign = 'left';
    g.fillText('LH', x0 + 130, y0 + CH / 2 + 6);
    g.font = `900 44px ${KFONT}`;
    g.fillText('한국토지주택공사', x0 + 236, y0 + CH / 2 + 4);
  }
  // 8: 진주화평교회 (흰 글자 — 외벽 회색 패널·입구 간판에 모두 사용)
  {
    const [x0, y0] = xy(8);
    g.clearRect(x0, y0, CW, CH);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `900 66px ${KFONT}`;
    g.lineJoin = 'round';
    g.lineWidth = 9;
    g.strokeStyle = 'rgba(28, 34, 44, 0.72)';
    g.strokeText('진주화평교회', x0 + CW / 2, y0 + CH / 2 + 3);
    g.fillStyle = '#ffffff';
    g.fillText('진주화평교회', x0 + CW / 2, y0 + CH / 2 + 3);
  }
  return { tex: canvasTexture(c, { aniso: 8 }), cells: gridCells(COLS, ROWS) };
}

// ── 축구장 잔디 + 라인 (메인 경기장 105×68 포함, 80m × 176m 영역) ──
//  UV: u = 0.5 + lx/80, v = 0.5 - lz/176  (lx,lz = 로컬 m)
export function makePitchTex() {
  const W = 640, H = 1408; // 8px / m
  const { c, g } = makeCanvas(W, H);
  const PX = (x) => W / 2 + x * 8;
  const PY = (z) => H / 2 + z * 8;
  const rnd = mulberry32(5512);
  // 잔디 바탕 + 잔디 깎기 줄무늬 (세로 16줄)
  for (let i = 0; i < 16; i++) {
    g.fillStyle = i % 2 === 0 ? '#4d8f3d' : '#3f7a31';
    g.fillRect((i * W) / 16, 0, W / 16 + 1, H);
  }
  // 잔디 결
  for (let k = 0; k < 12000; k++) {
    g.fillStyle = `rgba(${rnd() < 0.5 ? '28,64,22' : '150,204,110'},${(0.04 + rnd() * 0.07).toFixed(2)})`;
    g.fillRect(rnd() * W, rnd() * H, 2 + rnd() * 2, 6 + rnd() * 10);
  }
  // 흰색 라인
  g.strokeStyle = 'rgba(250,252,248,0.95)';
  g.fillStyle = 'rgba(250,252,248,0.95)';
  g.lineWidth = 7;
  g.lineJoin = 'miter';
  // 필드 경계 105×68
  g.strokeRect(PX(-34), PY(-52.5), 68 * 8, 105 * 8);
  // 하프라인 · 센터서클
  g.beginPath(); g.moveTo(PX(-34), PY(0)); g.lineTo(PX(34), PY(0)); g.stroke();
  g.beginPath(); g.arc(PX(0), PY(0), 9.15 * 8, 0, Math.PI * 2); g.stroke();
  g.beginPath(); g.arc(PX(0), PY(0), 7, 0, Math.PI * 2); g.fill();
  // 양쪽 페널티 에어리어 (16.5 × 40.32), 골 에어리어 (5.5 × 18.32)
  for (const sgn of [-1, 1]) {
    const gz = sgn * 52.5;
    g.strokeRect(PX(-20.16), sgn > 0 ? PY(gz - 16.5) : PY(gz), 40.32 * 8, 16.5 * 8);
    g.strokeRect(PX(-9.16), sgn > 0 ? PY(gz - 5.5) : PY(gz), 18.32 * 8, 5.5 * 8);
    // 페널티 스폿 + 아크
    const sz = sgn * (52.5 - 11);
    g.beginPath(); g.arc(PX(0), PY(sz), 6, 0, Math.PI * 2); g.fill();
    g.beginPath();
    if (sgn > 0) g.arc(PX(0), PY(sz), 9.15 * 8, Math.PI * 1.15, Math.PI * 1.85);
    else g.arc(PX(0), PY(sz), 9.15 * 8, Math.PI * 0.15, Math.PI * 0.85);
    g.stroke();
  }
  // 코너 아크
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    g.beginPath();
    g.arc(PX(sx * 34), PY(sz * 52.5), 8, 0, Math.PI * 2);
    g.save(); g.clip ? 0 : 0; g.restore();
  }
  return canvasTexture(c, { aniso: 8 });
}

// ── 잔디 타일 (보조구장·학교 운동장용) ────────────────────────────
export function makeTurfTex() {
  const S = 256;
  const { c, g } = makeCanvas(S, S);
  const rnd = mulberry32(9911);
  g.fillStyle = '#4f9140';
  g.fillRect(0, 0, S, S);
  for (let i = 0; i < 4; i++) {
    g.fillStyle = i % 2 === 0 ? 'rgba(70,140,58,0.55)' : 'rgba(56,116,46,0.55)';
    g.fillRect((i * S) / 4, 0, S / 4 + 1, S);
  }
  for (let k = 0; k < 1500; k++) {
    g.fillStyle = `rgba(${rnd() < 0.5 ? '30,70,24' : '150,210,120'},${(0.05 + rnd() * 0.08).toFixed(2)})`;
    g.fillRect(rnd() * S, rnd() * S, 1 + rnd() * 2, 4 + rnd() * 6);
  }
  const t = canvasTexture(c, { aniso: 4 });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// ── 경기장 광장 포장 (1024², 원형 방사형 테라코타) ──────────────────
export function makePlazaTex() {
  const S = 1024, R = S / 2;
  const { c, g } = makeCanvas(S, S);
  const rnd = mulberry32(2020);
  g.fillStyle = '#c2714f';
  g.fillRect(0, 0, S, S);
  // 바깥 링들
  const ring = (r0, r1, col) => {
    g.beginPath();
    g.arc(R, R, r1 * R, 0, Math.PI * 2);
    g.arc(R, R, r0 * R, 0, Math.PI * 2, true);
    g.fillStyle = col;
    g.fill();
  };
  ring(0, 1.0, '#c2714f');
  ring(0.93, 1.0, '#cdc5b4'); // 외곽 화강암 산책로
  ring(0.915, 0.93, '#8d5138');
  ring(0.80, 0.915, '#b85e3b');
  ring(0.775, 0.80, '#dcd3bf');
  ring(0.755, 0.775, '#8c4a2e');
  ring(0.0, 0.755, '#c47452');
  // 방사형 줄눈 48개
  g.strokeStyle = 'rgba(70,36,22,0.35)';
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * Math.PI * 2;
    g.lineWidth = i % 4 === 0 ? 4 : 2;
    g.beginPath();
    g.moveTo(R + Math.cos(a) * R * 0.0, R + Math.sin(a) * R * 0.0);
    g.lineTo(R + Math.cos(a) * R, R + Math.sin(a) * R);
    g.stroke();
  }
  // 동심 줄눈
  g.strokeStyle = 'rgba(64,32,18,0.3)';
  for (const rr of [0.26, 0.38, 0.5, 0.62, 0.7, 0.86, 0.96]) {
    g.lineWidth = 2;
    g.beginPath();
    g.arc(R, R, rr * R, 0, Math.PI * 2);
    g.stroke();
  }
  // 붉은 테라코타 강조 호 (남측 진입 광장)
  g.lineWidth = 18;
  g.strokeStyle = 'rgba(176,66,42,0.55)';
  g.beginPath(); g.arc(R, R, 0.865 * R, Math.PI * 0.12, Math.PI * 0.42); g.stroke();
  g.beginPath(); g.arc(R, R, 0.865 * R, Math.PI * 1.12, Math.PI * 1.42); g.stroke();
  // 포석 얼룩 + 이음면
  for (let k = 0; k < 2600; k++) {
    const x = rnd() * S, y = rnd() * S;
    g.fillStyle = `rgba(${rnd() < 0.5 ? '60,30,18' : '255,232,210'},${(0.03 + rnd() * 0.05).toFixed(2)})`;
    g.fillRect(x, y, 2 + rnd() * 8, 1 + rnd() * 3);
  }
  // 블록 이음 (동심 호 짧은 조각들)
  g.strokeStyle = 'rgba(60,30,18,0.16)';
  g.lineWidth = 1.5;
  for (let rr = 0.1; rr < 1; rr += 0.035) {
    g.beginPath(); g.arc(R, R, rr * R, 0, Math.PI * 2); g.stroke();
  }
  return canvasTexture(c, { aniso: 8 });
}

// ── 관중석 텍스처 (1줄 4석, 버텍스 컬러로 좌석 색을 바꿈) ───────────
export function makeSeatTex() {
  const S = 256;
  const { c, g } = makeCanvas(S, S);
  g.fillStyle = '#4b4f55';
  g.fillRect(0, 0, S, S);
  for (let i = 0; i < 4; i++) {
    const x = i * 64 + 6;
    // 좌석 등받이 (밝은 회색 → 버텍스 컬러 곱)
    const gr = g.createLinearGradient(x, 30, x, 226);
    gr.addColorStop(0, '#ffffff');
    gr.addColorStop(0.55, '#e2e4e6');
    gr.addColorStop(1, '#a8acb2');
    g.fillStyle = gr;
    g.beginPath();
    g.roundRect(x, 54, 52, 168, 12);
    g.fill();
    // 좌석 윗면 하이라이트
    g.fillStyle = 'rgba(255,255,255,0.65)';
    g.fillRect(x + 6, 58, 40, 10);
    // 팔걸이·그림자
    g.fillStyle = 'rgba(20,22,26,0.55)';
    g.fillRect(x - 6, 84, 6, 128);
    g.fillRect(x + 52, 84, 6, 128);
    g.fillStyle = 'rgba(0,0,0,0.28)';
    g.fillRect(x + 4, 214, 44, 10);
  }
  // 통로 바닥(위쪽 띠)
  g.fillStyle = '#6c7076';
  g.fillRect(0, 0, S, 40);
  const t = canvasTexture(c, { aniso: 4 });
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

// ── 주차장 아스팔트 (1칸 = 2.7m, 타일) ─────────────────────────────
export function makeParkingTex() {
  const S = 256;
  const { c, g } = makeCanvas(S, S);
  const rnd = mulberry32(4141);
  g.fillStyle = '#3a3f45';
  g.fillRect(0, 0, S, S);
  for (let k = 0; k < 2200; k++) {
    g.fillStyle = `rgba(${rnd() < 0.5 ? '20,22,26' : '150,156,164'},${(0.04 + rnd() * 0.06).toFixed(2)})`;
    g.fillRect(rnd() * S, rnd() * S, 1 + rnd() * 4, 1 + rnd() * 3);
  }
  // 주차선 (왼쪽 경계) + 정지 블록 선
  g.fillStyle = 'rgba(238,240,242,0.9)';
  g.fillRect(0, 30, 10, S - 60);
  g.fillStyle = 'rgba(238,240,242,0.75)';
  g.fillRect(10, S - 34, S - 10, 8);
  const t = canvasTexture(c, { aniso: 4 });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
