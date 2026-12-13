// SPDX-License-Identifier: AGPL-3.0-only
import type { AccessStatus, LinkItem, PlaceStatus } from '../api/types';

export interface DemoSeedPlace {
  id: string;
  name: string;
  wgsLng: number;
  wgsLat: number;
  address: string;
  province: string;
  city: string;
  district: string;
  adcode: string;
  category: string;
  additionalCategories: string[];
  tags: string[];
  status: PlaceStatus;
  accessStatus: AccessStatus;
  accessInfoDate: string | null;
  note: string;
  transportNote: string;
  links: LinkItem[];
  coverPalette: [string, string, string];
  coverLabel: string;
}

export const DEMO_SEED_PLACES: DemoSeedPlace[] = [
  {
    id: '11111111-1111-4111-8111-111111111101',
    name: '雾岚旧泵房遗址',
    wgsLng: 106.5678,
    wgsLat: 29.5502,
    address: '重庆市南岸区南滨路西段江岸平台',
    province: '重庆市',
    city: '重庆市',
    district: '南岸区',
    adcode: '500108',
    category: '工业遗址',
    additionalCategories: ['摄影点'],
    tags: ['日落', '工业风', '江景'],
    status: 'want_to_go',
    accessStatus: 'allowed',
    accessInfoDate: '2026-11',
    note: '保留了完整的老红砖拱窗与钢结构桁架，下午四点半左右斜射光打在墙面上很有层次感。',
    transportNote: '轨道环线至上浩站 2 号口步行约 12 分钟，沿江步道下台阶即达。',
    links: [{ url: 'https://www.xiaohongshu.com/', title: '实拍机位参考笔记' }],
    coverPalette: ['#3d4f5c', '#5b6d72', '#d4845a'],
    coverLabel: '工业遗址 · 示范封面',
  },
  {
    id: '11111111-1111-4111-8111-111111111102',
    name: '星河渡口观察台',
    wgsLng: 106.5686,
    wgsLat: 29.5509,
    address: '重庆市南岸区长江北岸老轮渡栈道旁',
    province: '重庆市',
    city: '重庆市',
    district: '南岸区',
    adcode: '500108',
    category: '摄影点',
    additionalCategories: ['城市景观'],
    tags: ['蓝调时刻', '夜景', '长焦'],
    status: 'visited',
    accessStatus: 'allowed',
    accessInfoDate: '2026-10',
    note: '视野开阔无遮挡，适合带 70-200mm 拍对岸立交与货轮同框，雨后江面起雾最出片。',
    transportNote: '公交 373 路老码头站下车步行 4 分钟。',
    links: [],
    coverPalette: ['#253854', '#466185', '#7ea1c4'],
    coverLabel: '蓝调江景 · 示范封面',
  },
  {
    id: '11111111-1111-4111-8111-111111111103',
    name: '松风山坡公园',
    wgsLng: 106.5812,
    wgsLat: 29.5554,
    address: '重庆市南岸区南山北麓森林步道入口',
    province: '重庆市',
    city: '重庆市',
    district: '南岸区',
    adcode: '500108',
    category: '公园',
    additionalCategories: ['自然景观'],
    tags: ['森林', '徒步', '阴天出片'],
    status: 'want_to_go',
    accessStatus: 'allowed',
    accessInfoDate: '2026-12',
    note: '隐蔽的青苔石梯与高大马尾松林，早晨薄雾时氛围极静谧，顺路可以和旧泵房串成半日线。',
    transportNote: '打车定位至北麓步道口，徒步上行 15 分钟。',
    links: [],
    coverPalette: ['#2e4739', '#4f6d55', '#87a683'],
    coverLabel: '山林步道 · 示范封面',
  },
  {
    id: '11111111-1111-4111-8111-111111111104',
    name: '鹅岭旧印制二厂天台',
    wgsLng: 106.5378,
    wgsLat: 29.5529,
    address: '重庆市渝中区鹅岭正街 1 号文创区',
    province: '重庆市',
    city: '重庆市',
    district: '渝中区',
    adcode: '500103',
    category: '建筑',
    additionalCategories: ['工业遗址'],
    tags: ['复古', '红砖', '俯瞰'],
    status: 'visited',
    accessStatus: 'allowed',
    accessInfoDate: '2026-09',
    note: '老厂房改造空间，工作日上午人很少，顺着外挂铁梯能拍到嘉陵江与山城阶梯叠影。',
    transportNote: '轨道 1 号线鹅岭站 1 号口步行 10 分钟。',
    links: [],
    coverPalette: ['#523c36', '#835f4f', '#c79a79'],
    coverLabel: '红砖厂房 · 示范封面',
  },
  {
    id: '11111111-1111-4111-8111-111111111105',
    name: '青石老粮仓片区',
    wgsLng: 106.5975,
    wgsLat: 29.5778,
    address: '重庆市江北区北滨二路老仓房旧址',
    province: '重庆市',
    city: '重庆市',
    district: '江北区',
    adcode: '500105',
    category: '废墟',
    additionalCategories: ['建筑'],
    tags: ['待核实', '老建筑'],
    status: 'on_hold',
    accessStatus: 'unknown',
    accessInfoDate: '2026-08',
    note: '外围近期传闻在围挡修缮，出发前建议先确认外墙通道是否开放，注意安全切勿翻越。',
    transportNote: '轨道 9 号线江北城附近换乘公交前往。',
    links: [],
    coverPalette: ['#3a3c48', '#5c5f6e', '#948e82'],
    coverLabel: '老仓房 · 示范封面',
  },
  {
    id: '11111111-1111-4111-8111-111111111106',
    name: '黄桷坪老电厂冷却塔群',
    wgsLng: 106.5442,
    wgsLat: 29.4968,
    address: '重庆市九龙坡区黄桷坪发电厂南侧江畔',
    province: '重庆市',
    city: '重庆市',
    district: '九龙坡区',
    adcode: '500107',
    category: '工业遗址',
    additionalCategories: ['摄影点'],
    tags: ['巨构', '双塔', '铁轨'],
    status: 'want_to_go',
    accessStatus: 'allowed',
    accessInfoDate: '2026-11',
    note: '两座双曲线冷却塔与老铁路支线同框，阴天或薄雾天拍出来极有电影质感。',
    transportNote: '公交 233 路电厂站下车，顺老铁轨外围步道步行 6 分钟。',
    links: [],
    coverPalette: ['#3c414d', '#687082', '#d08b5b'],
    coverLabel: '冷却塔 · 示范封面',
  },
  {
    id: '11111111-1111-4111-8111-111111111107',
    name: '下浩里石阶老街',
    wgsLng: 106.5884,
    wgsLat: 29.5561,
    address: '重庆市南岸区南滨路东水门大桥南桥头',
    province: '重庆市',
    city: '重庆市',
    district: '南岸区',
    adcode: '500108',
    category: '建筑',
    additionalCategories: ['店铺'],
    tags: ['石阶', '黄葛树', '夜景'],
    status: 'visited',
    accessStatus: 'allowed',
    accessInfoDate: '2026-12',
    note: '顺山势蜿蜒的青砖石阶与老吊脚楼，傍晚亮灯后桥下轨道穿楼感很强。',
    transportNote: '轨道 6 号线上新街站 1 号口步行 5 分钟。',
    links: [],
    coverPalette: ['#4a3d33', '#7a6352', '#e0a96d'],
    coverLabel: '老街石阶 · 示范封面',
  },
  {
    id: '11111111-1111-4111-8111-111111111108',
    name: '川美坦克库艺术中心',
    wgsLng: 106.5336,
    wgsLat: 29.4994,
    address: '重庆市九龙坡区黄桷坪正街 108 号',
    province: '重庆市',
    city: '重庆市',
    district: '九龙坡区',
    adcode: '500107',
    category: '展览',
    additionalCategories: ['建筑'],
    tags: ['当代艺术', '涂鸦墙', '独立空间'],
    status: 'want_to_go',
    accessStatus: 'allowed',
    accessInfoDate: '2026-11',
    note: '由老仓库改造的独立展厅群，常有实验影像与装置展，楼间连廊采光很好。',
    transportNote: '轨道 18 号线四川美术学院站步行 8 分钟。',
    links: [],
    coverPalette: ['#43385c', '#6d5b94', '#b89de0'],
    coverLabel: '独立展厅 · 示范封面',
  },
  {
    id: '11111111-1111-4111-8111-111111111109',
    name: '嘉陵江旧缆车遗址站',
    wgsLng: 106.5719,
    wgsLat: 29.5635,
    address: '重庆市渝中区沧白路江岸崖壁下方',
    province: '重庆市',
    city: '重庆市',
    district: '渝中区',
    adcode: '500103',
    category: '废墟',
    additionalCategories: ['工业遗址'],
    tags: ['缆车轨道', '历史遗存', '江风'],
    status: 'want_to_go',
    accessStatus: 'unknown',
    accessInfoDate: '2026-10',
    note: '残存的混凝土斜坡道和旧钢索底座，仅在江岸步道远观取景，注意湿滑台阶。',
    transportNote: '轨道 2 号线临江门站步行 11 分钟。',
    links: [],
    coverPalette: ['#3c353d', '#6d5460', '#c7798a'],
    coverLabel: '旧缆车站 · 示范封面',
  },
  {
    id: '11111111-1111-4111-8111-111111111110',
    name: '重庆工业博物馆主展馆',
    wgsLng: 106.4945,
    wgsLat: 29.4772,
    address: '重庆市大渡口区义渡路 999 号重钢原型钢厂旧址',
    province: '重庆市',
    city: '重庆市',
    district: '大渡口区',
    adcode: '500104',
    category: '博物馆',
    additionalCategories: ['工业遗址'],
    tags: ['蒸汽机', '钢厂', '室内'],
    status: 'visited',
    accessStatus: 'allowed',
    accessInfoDate: '2026-11',
    note: '完整保留了百年 8000 马力蒸汽机与大型轧钢车间，下雨天备选室内拍摄地。',
    transportNote: '轨道 2 号线大渡口站换乘公交 207 路直达。',
    links: [],
    coverPalette: ['#4f3d32', '#826451', '#c4a489'],
    coverLabel: '钢厂展馆 · 示范封面',
  },
  {
    id: '11111111-1111-4111-8111-111111111111',
    name: '广阳岛东岛头草甸',
    wgsLng: 106.7348,
    wgsLat: 29.5916,
    address: '重庆市南岸区峡口镇广阳岛东侧江岸',
    province: '重庆市',
    city: '重庆市',
    district: '南岸区',
    adcode: '500108',
    category: '自然景观',
    additionalCategories: ['公园'],
    tags: ['江心岛', '风吹麦浪', '开阔'],
    status: 'want_to_go',
    accessStatus: 'allowed',
    accessInfoDate: '2026-12',
    note: '长江江心最大绿岛，视野无高楼遮挡，晴天傍晚金色江面和芒草特别治愈。',
    transportNote: '轨道 6 号线长生桥站换乘岛内观光接驳车。',
    links: [],
    coverPalette: ['#1f5052', '#35857f', '#89c7b7'],
    coverLabel: '江心草甸 · 示范封面',
  },
  {
    id: '11111111-1111-4111-8111-111111111112',
    name: '白象居空中连廊 12 层',
    wgsLng: 106.5831,
    wgsLat: 29.5559,
    address: '重庆市渝中区白象街 1-6 号居民楼',
    province: '重庆市',
    city: '重庆市',
    district: '渝中区',
    adcode: '500103',
    category: '摄影点',
    additionalCategories: ['建筑'],
    tags: ['长江索道', '魔幻地形', '胶片感'],
    status: 'visited',
    accessStatus: 'allowed',
    accessInfoDate: '2026-10',
    note: '3 号楼与 4 号楼之间平台可拍索道轿厢从建筑缝隙穿行，保持安静勿扰居民。',
    transportNote: '轨道 1/6 号线小什字站 8 号口步行 9 分钟。',
    links: [],
    coverPalette: ['#26456b', '#4173a8', '#89b7de'],
    coverLabel: '空中连廊 · 示范封面',
  },
  {
    id: '11111111-1111-4111-8111-111111111113',
    name: '北仓里旧纺织厂书店',
    wgsLng: 106.5301,
    wgsLat: 29.5754,
    address: '重庆市江北区建北一支路塔坪 55 号',
    province: '重庆市',
    city: '重庆市',
    district: '江北区',
    adcode: '500105',
    category: '店铺',
    additionalCategories: ['建筑'],
    tags: ['独立书店', '咖啡', '歇脚'],
    status: 'want_to_go',
    accessStatus: 'allowed',
    accessInfoDate: '2026-12',
    note: '江北纺织仓库改造而成的安静书店与咖啡馆，逛完废墟正好过来整理照片。',
    transportNote: '轨道 3 号线观音桥站 4 号口步行 8 分钟。',
    links: [],
    coverPalette: ['#5e3c24', '#9c6334', '#e3a668'],
    coverLabel: '旧厂书店 · 示范封面',
  },
  {
    id: '11111111-1111-4111-8111-111111111114',
    name: '铜元局双螺旋立交观景台',
    wgsLng: 106.5517,
    wgsLat: 29.5389,
    address: '重庆市南岸区铜元局轨道站外高架步道',
    province: '重庆市',
    city: '重庆市',
    district: '南岸区',
    adcode: '500108',
    category: '城市景观',
    additionalCategories: ['摄影点'],
    tags: ['立交桥', '赛博夜景', '车轨'],
    status: 'want_to_go',
    accessStatus: 'allowed',
    accessInfoDate: '2026-11',
    note: '三层螺旋匝道叠加轨道高架，入夜后带三脚架长曝光车流线条极有冲击力。',
    transportNote: '轨道 3 号线铜元局站 1 号口出站步行 3 分钟。',
    links: [],
    coverPalette: ['#243054', '#3e548f', '#7395db'],
    coverLabel: '立交夜景 · 示范封面',
  },
];

/**
 * Synthesize a lightweight scenic gradient WebP/JPEG Blob for demo covers so the public Demo
 * looks crisp immediately without shipping copyrighted third-party photos.
 */
export async function generateDemoCoverBlob(
  palette: [string, string, string],
  _title: string,
  _subtitle: string,
): Promise<{ blob: Blob; width: number; height: number }> {
  const width = 640;
  const height = 480;
  if (typeof document === 'undefined') {
    return { blob: new Blob([], { type: 'image/webp' }), width, height };
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, width, height);
    grad.addColorStop(0, palette[0]);
    grad.addColorStop(0.55, palette[1]);
    grad.addColorStop(1, palette[2]);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    // Atmospheric twilight glow + layered mountain / river ridge silhouettes (zero text clutter)
    const glow = ctx.createRadialGradient(
      width * 0.72,
      height * 0.26,
      14,
      width * 0.72,
      height * 0.26,
      230,
    );
    glow.addColorStop(0, 'rgba(255, 255, 255, 0.34)');
    glow.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);

    ctx.fillStyle = 'rgba(12, 18, 32, 0.18)';
    ctx.beginPath();
    ctx.moveTo(0, height * 0.62);
    ctx.quadraticCurveTo(width * 0.24, height * 0.44, width * 0.52, height * 0.56);
    ctx.quadraticCurveTo(width * 0.8, height * 0.68, width, height * 0.48);
    ctx.lineTo(width, height);
    ctx.lineTo(0, height);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = 'rgba(10, 14, 24, 0.28)';
    ctx.beginPath();
    ctx.moveTo(0, height * 0.76);
    ctx.quadraticCurveTo(width * 0.32, height * 0.62, width * 0.62, height * 0.74);
    ctx.quadraticCurveTo(width * 0.86, height * 0.82, width, height * 0.68);
    ctx.lineTo(width, height);
    ctx.lineTo(0, height);
    ctx.closePath();
    ctx.fill();
  }

  const blob = await new Promise<Blob>((resolve) => {
    canvas.toBlob(
      (result) => resolve(result ?? new Blob([], { type: 'image/jpeg' })),
      'image/webp',
      0.86,
    );
  });
  return { blob, width, height };
}
