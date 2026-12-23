// Geography used by seeding, routing and the GPS simulator.

export const PROVINCES = [
  // code, name, zh, kind, capital, capital_zh, lat, lng
  ['GD', 'Guangdong', '广东', 'province', 'Guangzhou', '广州', 23.1291, 113.2644],
  ['ZJ', 'Zhejiang', '浙江', 'province', 'Hangzhou', '杭州', 30.2741, 120.1551],
  ['JS', 'Jiangsu', '江苏', 'province', 'Nanjing', '南京', 32.0603, 118.7969],
  ['FJ', 'Fujian', '福建', 'province', 'Fuzhou', '福州', 26.0745, 119.2965],
  ['SD', 'Shandong', '山东', 'province', 'Jinan', '济南', 36.6512, 117.1201],
  ['HE', 'Hebei', '河北', 'province', 'Shijiazhuang', '石家庄', 38.0428, 114.5149],
  ['HA', 'Henan', '河南', 'province', 'Zhengzhou', '郑州', 34.7466, 113.6254],
  ['HB', 'Hubei', '湖北', 'province', 'Wuhan', '武汉', 30.5928, 114.3055],
  ['HN', 'Hunan', '湖南', 'province', 'Changsha', '长沙', 28.2282, 112.9388],
  ['JX', 'Jiangxi', '江西', 'province', 'Nanchang', '南昌', 28.6820, 115.8579],
  ['AH', 'Anhui', '安徽', 'province', 'Hefei', '合肥', 31.8206, 117.2272],
  ['SX', 'Shanxi', '山西', 'province', 'Taiyuan', '太原', 37.8706, 112.5489],
  ['SN', 'Shaanxi', '陕西', 'province', "Xi'an", '西安', 34.3416, 108.9398],
  ['SC', 'Sichuan', '四川', 'province', 'Chengdu', '成都', 30.5728, 104.0668],
  ['YN', 'Yunnan', '云南', 'province', 'Kunming', '昆明', 25.0389, 102.7183],
  ['GZ', 'Guizhou', '贵州', 'province', 'Guiyang', '贵阳', 26.6470, 106.6302],
  ['HI', 'Hainan', '海南', 'province', 'Haikou', '海口', 20.0440, 110.1999],
  ['GS', 'Gansu', '甘肃', 'province', 'Lanzhou', '兰州', 36.0611, 103.8343],
  ['QH', 'Qinghai', '青海', 'province', 'Xining', '西宁', 36.6171, 101.7782],
  ['LN', 'Liaoning', '辽宁', 'province', 'Shenyang', '沈阳', 41.8057, 123.4315],
  ['JL', 'Jilin', '吉林', 'province', 'Changchun', '长春', 43.8171, 125.3235],
  ['HL', 'Heilongjiang', '黑龙江', 'province', 'Harbin', '哈尔滨', 45.8038, 126.5350],
  ['GX', 'Guangxi', '广西', 'autonomous_region', 'Nanning', '南宁', 22.8170, 108.3665],
  ['NM', 'Inner Mongolia', '内蒙古', 'autonomous_region', 'Hohhot', '呼和浩特', 40.8426, 111.7492],
  ['NX', 'Ningxia', '宁夏', 'autonomous_region', 'Yinchuan', '银川', 38.4872, 106.2309],
  ['XJ', 'Xinjiang', '新疆', 'autonomous_region', 'Urumqi', '乌鲁木齐', 43.8256, 87.6168],
  ['XZ', 'Tibet', '西藏', 'autonomous_region', 'Lhasa', '拉萨', 29.6520, 91.1721],
  ['BJ', 'Beijing', '北京', 'municipality', 'Beijing', '北京', 39.9042, 116.4074],
  ['SH', 'Shanghai', '上海', 'municipality', 'Shanghai', '上海', 31.2304, 121.4737],
  ['TJ', 'Tianjin', '天津', 'municipality', 'Tianjin', '天津', 39.3434, 117.3616],
  ['CQ', 'Chongqing', '重庆', 'municipality', 'Chongqing', '重庆', 29.5630, 106.5516],
];

// The central storage hall
export const WAREHOUSE = {
  code: 'CAN-01', name: 'Guangzhou Baiyun Storage Hall', city: 'Guangzhou',
  address: 'Baiyun District, Guangzhou, Guangdong, China', lat: 23.2405, lng: 113.2985,
};

export const DESTINATIONS = [
  // cc, country, region, city, lat, lng, modes
  ['AF', 'Afghanistan', 'central_asia', 'Kabul', 34.5553, 69.2075, 'truck,rail,air'],
  ['AF', 'Afghanistan', 'central_asia', 'Mazar-i-Sharif', 36.7090, 67.1109, 'rail,truck'],
  ['AF', 'Afghanistan', 'central_asia', 'Herat', 34.3529, 62.2040, 'rail,truck'],
  ['PK', 'Pakistan', 'south_asia', 'Islamabad', 33.6844, 73.0479, 'truck,air'],
  ['PK', 'Pakistan', 'south_asia', 'Lahore', 31.5204, 74.3587, 'truck,air'],
  ['PK', 'Pakistan', 'south_asia', 'Karachi', 24.8607, 67.0011, 'truck,sea,air'],
  ['IR', 'Iran', 'middle_east', 'Tehran', 35.6892, 51.3890, 'rail,air'],
  ['IR', 'Iran', 'middle_east', 'Mashhad', 36.2605, 59.6168, 'rail'],
  ['AE', 'United Arab Emirates', 'middle_east', 'Dubai', 25.2048, 55.2708, 'sea,air'],
  ['SA', 'Saudi Arabia', 'middle_east', 'Riyadh', 24.7136, 46.6753, 'sea,air'],
  ['QA', 'Qatar', 'middle_east', 'Doha', 25.2854, 51.5310, 'air,sea'],
  ['TR', 'Türkiye', 'europe', 'Istanbul', 41.0082, 28.9784, 'rail,air'],
  ['DE', 'Germany', 'europe', 'Duisburg', 51.4344, 6.7623, 'rail,air'],
  ['PL', 'Poland', 'europe', 'Warsaw', 52.2297, 21.0122, 'rail,air'],
  ['IT', 'Italy', 'europe', 'Milan', 45.4642, 9.1900, 'rail,air,sea'],
];

// Named way-points: real cities and border crossings along well known freight corridors.
const P = {
  CAN: [23.2405, 113.2985, 'Guangzhou Storage Hall'],
  CHANGSHA: [28.2282, 112.9388, 'Changsha'],
  WUHAN: [30.5928, 114.3055, 'Wuhan'],
  XIAN: [34.3416, 108.9398, "Xi'an rail hub"],
  LANZHOU: [36.0611, 103.8343, 'Lanzhou'],
  JIAYUGUAN: [39.7731, 98.2890, 'Jiayuguan'],
  HAMI: [42.8186, 93.5150, 'Hami'],
  URUMQI: [43.8256, 87.6168, 'Urumqi'],
  KHORGOS: [44.2130, 80.4170, 'Khorgos border crossing'],
  ALMATY: [43.2389, 76.8897, 'Almaty'],
  TASHKENT: [41.2995, 69.2401, 'Tashkent'],
  SAMARKAND: [39.6542, 66.9597, 'Samarkand'],
  TERMEZ: [37.2242, 67.2783, 'Termez'],
  HAIRATAN: [37.2130, 67.4210, 'Hairatan border (customs)'],
  BUKHARA: [39.7747, 64.4286, 'Bukhara'],
  TURKMENABAT: [39.0733, 63.5786, 'Turkmenabat'],
  SARAKHS: [36.5300, 61.1600, 'Sarakhs border (customs)'],
  KASHGAR: [39.4704, 75.9898, 'Kashgar'],
  KHUNJERAB: [36.8500, 75.4280, 'Khunjerab Pass (customs)'],
  SOST: [36.6930, 74.8180, 'Sost dry port'],
  GILGIT: [35.9208, 74.3080, 'Gilgit'],
  ABBOTTABAD: [34.1688, 73.2215, 'Abbottabad'],
  ASTANA: [51.1694, 71.4491, 'Astana'],
  YEKATERINBURG: [56.8389, 60.6057, 'Yekaterinburg'],
  KAZAN: [55.7963, 49.1088, 'Kazan'],
  MOSCOW: [55.7558, 37.6173, 'Moscow'],
  MINSK: [53.9006, 27.5590, 'Minsk'],
  MALASZEWICZE: [52.0333, 23.5333, 'Małaszewicze border (EU customs)'],
  BAKU: [40.4093, 49.8671, 'Baku'],
  TBILISI: [41.7151, 44.8271, 'Tbilisi'],
  KARS: [40.6013, 43.0975, 'Kars'],
  ANKARA: [39.9334, 32.8597, 'Ankara'],
  NANSHA: [22.6400, 113.6500, 'Nansha port'],
  SINGAPORE: [1.2644, 103.8222, 'Singapore strait'],
  MALACCA: [4.5, 99.5, 'Strait of Malacca'],
  COLOMBO: [6.9, 79.6, 'Off Colombo'],
  ARABIAN_SEA: [16.0, 62.0, 'Arabian Sea'],
  HORMUZ: [26.4, 56.6, 'Strait of Hormuz'],
  ADEN: [12.4, 46.0, 'Gulf of Aden'],
  SUEZ: [29.95, 32.55, 'Suez Canal'],
  MESSINA: [36.0, 15.0, 'Mediterranean'],
  GENOA: [44.4056, 8.9463, 'Port of Genoa'],
};

const R = (...keys) => keys.map((k) => P[k]);

// Corridor per destination city & mode. Air routes are generated as great-circle arcs.
const CORRIDORS = {
  'Kabul:rail': [...R('CAN', 'CHANGSHA', 'XIAN', 'LANZHOU', 'HAMI', 'URUMQI', 'KHORGOS', 'ALMATY', 'TASHKENT', 'TERMEZ', 'HAIRATAN'), [36.709, 67.111, 'Mazar-i-Sharif'], [34.5553, 69.2075, 'Kabul']],
  'Kabul:truck': [...R('CAN', 'CHANGSHA', 'XIAN', 'LANZHOU', 'HAMI', 'URUMQI', 'KASHGAR', 'KHUNJERAB', 'SOST', 'GILGIT', 'ABBOTTABAD'), [34.0151, 71.5249, 'Peshawar'], [34.0918, 71.1000, 'Torkham border (customs)'], [34.4342, 70.4478, 'Jalalabad'], [34.5553, 69.2075, 'Kabul']],
  'Mazar-i-Sharif:rail': [...R('CAN', 'CHANGSHA', 'XIAN', 'LANZHOU', 'HAMI', 'URUMQI', 'KHORGOS', 'ALMATY', 'TASHKENT', 'TERMEZ', 'HAIRATAN'), [36.709, 67.111, 'Mazar-i-Sharif']],
  'Mazar-i-Sharif:truck': [...R('CAN', 'CHANGSHA', 'XIAN', 'LANZHOU', 'HAMI', 'URUMQI', 'KHORGOS', 'ALMATY', 'TASHKENT', 'SAMARKAND', 'TERMEZ', 'HAIRATAN'), [36.709, 67.111, 'Mazar-i-Sharif']],
  'Herat:rail': [...R('CAN', 'CHANGSHA', 'XIAN', 'LANZHOU', 'HAMI', 'URUMQI', 'KHORGOS', 'ALMATY', 'TASHKENT', 'BUKHARA', 'TURKMENABAT'), [35.95, 62.2, 'Torghundi border (customs)'], [34.3529, 62.204, 'Herat']],
  'Herat:truck': [...R('CAN', 'CHANGSHA', 'XIAN', 'LANZHOU', 'HAMI', 'URUMQI', 'KHORGOS', 'ALMATY', 'TASHKENT', 'BUKHARA', 'TURKMENABAT'), [35.95, 62.2, 'Torghundi border (customs)'], [34.3529, 62.204, 'Herat']],
  'Islamabad:truck': [...R('CAN', 'CHANGSHA', 'XIAN', 'LANZHOU', 'HAMI', 'URUMQI', 'KASHGAR', 'KHUNJERAB', 'SOST', 'GILGIT', 'ABBOTTABAD'), [33.6844, 73.0479, 'Islamabad']],
  'Lahore:truck': [...R('CAN', 'CHANGSHA', 'XIAN', 'LANZHOU', 'HAMI', 'URUMQI', 'KASHGAR', 'KHUNJERAB', 'SOST', 'GILGIT', 'ABBOTTABAD'), [33.6844, 73.0479, 'Islamabad'], [31.5204, 74.3587, 'Lahore']],
  'Karachi:truck': [...R('CAN', 'CHANGSHA', 'XIAN', 'LANZHOU', 'HAMI', 'URUMQI', 'KASHGAR', 'KHUNJERAB', 'SOST', 'GILGIT', 'ABBOTTABAD'), [33.6844, 73.0479, 'Islamabad'], [30.1575, 71.5249, 'Multan'], [27.7052, 68.8574, 'Sukkur'], [24.8607, 67.0011, 'Karachi']],
  'Karachi:sea': [...R('CAN', 'NANSHA', 'SINGAPORE', 'MALACCA', 'COLOMBO', 'ARABIAN_SEA'), [24.8, 66.97, 'Port of Karachi']],
  'Tehran:rail': [...R('CAN', 'CHANGSHA', 'XIAN', 'LANZHOU', 'HAMI', 'URUMQI', 'KHORGOS', 'ALMATY', 'TASHKENT', 'BUKHARA', 'TURKMENABAT', 'SARAKHS'), [36.2605, 59.6168, 'Mashhad'], [36.4, 55.0, 'Shahrud'], [35.6892, 51.389, 'Tehran']],
  'Mashhad:rail': [...R('CAN', 'CHANGSHA', 'XIAN', 'LANZHOU', 'HAMI', 'URUMQI', 'KHORGOS', 'ALMATY', 'TASHKENT', 'BUKHARA', 'TURKMENABAT', 'SARAKHS'), [36.2605, 59.6168, 'Mashhad']],
  'Dubai:sea': [...R('CAN', 'NANSHA', 'SINGAPORE', 'MALACCA', 'COLOMBO', 'ARABIAN_SEA', 'HORMUZ'), [25.0112, 55.0617, 'Jebel Ali port'], [25.2048, 55.2708, 'Dubai']],
  'Riyadh:sea': [...R('CAN', 'NANSHA', 'SINGAPORE', 'MALACCA', 'COLOMBO', 'ARABIAN_SEA', 'HORMUZ'), [26.43, 50.1, 'Dammam port'], [24.7136, 46.6753, 'Riyadh']],
  'Doha:sea': [...R('CAN', 'NANSHA', 'SINGAPORE', 'MALACCA', 'COLOMBO', 'ARABIAN_SEA', 'HORMUZ'), [25.0, 51.6, 'Hamad port'], [25.2854, 51.531, 'Doha']],
  'Istanbul:rail': [...R('CAN', 'CHANGSHA', 'XIAN', 'LANZHOU', 'HAMI', 'URUMQI', 'KHORGOS', 'ALMATY'), [43.65, 51.17, 'Aktau port (Caspian)'], ...R('BAKU', 'TBILISI', 'KARS', 'ANKARA'), [41.0082, 28.9784, 'Istanbul']],
  'Duisburg:rail': [...R('CAN', 'WUHAN', 'XIAN', 'LANZHOU', 'HAMI', 'URUMQI', 'KHORGOS', 'ASTANA', 'YEKATERINBURG', 'KAZAN', 'MOSCOW', 'MINSK', 'MALASZEWICZE'), [52.2297, 21.0122, 'Warsaw'], [52.52, 13.405, 'Berlin'], [51.4344, 6.7623, 'Duisburg']],
  'Warsaw:rail': [...R('CAN', 'WUHAN', 'XIAN', 'LANZHOU', 'HAMI', 'URUMQI', 'KHORGOS', 'ASTANA', 'YEKATERINBURG', 'KAZAN', 'MOSCOW', 'MINSK', 'MALASZEWICZE'), [52.2297, 21.0122, 'Warsaw']],
  'Milan:rail': [...R('CAN', 'WUHAN', 'XIAN', 'LANZHOU', 'HAMI', 'URUMQI', 'KHORGOS', 'ASTANA', 'YEKATERINBURG', 'KAZAN', 'MOSCOW', 'MINSK', 'MALASZEWICZE'), [50.06, 19.94, 'Kraków'], [48.2082, 16.3738, 'Vienna'], [45.4642, 9.19, 'Milan']],
  'Milan:sea': [...R('CAN', 'NANSHA', 'SINGAPORE', 'MALACCA', 'COLOMBO', 'ADEN', 'SUEZ', 'MESSINA', 'GENOA'), [45.4642, 9.19, 'Milan']],
};

const toRad = (d) => (d * Math.PI) / 180;
const toDeg = (r) => (r * 180) / Math.PI;

export function haversineKm(a, b) {
  const R = 6371;
  const dLat = toRad(b[0] - a[0]);
  const dLng = toRad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function greatCircle(a, b, n = 24) {
  const [lat1, lon1, lat2, lon2] = [toRad(a[0]), toRad(a[1]), toRad(b[0]), toRad(b[1])];
  const d = 2 * Math.asin(Math.sqrt(Math.sin((lat2 - lat1) / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin((lon2 - lon1) / 2) ** 2));
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const f = i / n;
    const A = Math.sin((1 - f) * d) / Math.sin(d);
    const B = Math.sin(f * d) / Math.sin(d);
    const x = A * Math.cos(lat1) * Math.cos(lon1) + B * Math.cos(lat2) * Math.cos(lon2);
    const y = A * Math.cos(lat1) * Math.sin(lon1) + B * Math.cos(lat2) * Math.sin(lon2);
    const z = A * Math.sin(lat1) + B * Math.sin(lat2);
    pts.push([toDeg(Math.atan2(z, Math.sqrt(x * x + y * y))), toDeg(Math.atan2(y, x))]);
  }
  return pts;
}

export function routeLength(route) {
  let km = 0;
  for (let i = 1; i < route.length; i++) km += haversineKm(route[i - 1], route[i]);
  return km;
}

/** International route from the Guangzhou hall to a destination. */
export function internationalRoute(dest, mode) {
  if (mode === 'air') {
    const arc = greatCircle([23.3924, 113.2988], [dest.lat, dest.lng], 30);
    arc[0][2] = 'Guangzhou Baiyun Airport (CAN)';
    arc[arc.length - 1][2] = `${dest.city} airport`;
    return [P.CAN, ...arc];
  }
  const key = `${dest.city}:${mode}`;
  if (CORRIDORS[key]) return CORRIDORS[key];
  // fallback: any corridor for this city, else straight great-circle
  const any = Object.keys(CORRIDORS).find((k) => k.startsWith(dest.city + ':'));
  if (any) return CORRIDORS[any];
  return [P.CAN, ...greatCircle([P.CAN[0], P.CAN[1]], [dest.lat, dest.lng], 20).slice(1)];
}

/** Domestic truck route: supplier factory -> Guangzhou storage hall, through the provincial capital network. */
export function domesticRoute(from) {
  const start = [from.lat, from.lng, from.label || 'Supplier factory'];
  const end = P.CAN;
  const km = haversineKm(start, end);
  const pts = [start];
  // bend the line slightly so it reads like a highway, not a ruler
  const n = Math.max(3, Math.round(km / 150));
  for (let i = 1; i < n; i++) {
    const f = i / n;
    const lat = start[0] + (end[0] - start[0]) * f + Math.sin(f * Math.PI) * 0.35;
    const lng = start[1] + (end[1] - start[1]) * f + Math.sin(f * Math.PI * 2) * 0.25;
    pts.push([lat, lng]);
  }
  pts.push(end);
  return pts;
}

export const MODE_SPEED_KMH = { truck: 62, rail: 55, air: 820, sea: 34 };
// USD cents per kg — indicative 2027 tariffs used for quotes. Edit in one place.
export const FREIGHT_RATE = { truck: 95, rail: 70, air: 420, sea: 35 };
export const MODE_HANDLING_DAYS = { truck: 3, rail: 4, air: 2, sea: 6 };

export function quote(dest, mode, kg) {
  const route = internationalRoute(dest, mode);
  const km = routeLength(route);
  const transitDays = Math.ceil(km / (MODE_SPEED_KMH[mode] * (mode === 'air' ? 10 : 16)) + MODE_HANDLING_DAYS[mode]);
  const freight = Math.round(Math.max(kg, mode === 'air' ? 45 : 100) * FREIGHT_RATE[mode]);
  return { km: Math.round(km), transitDays, freightCents: freight };
}
