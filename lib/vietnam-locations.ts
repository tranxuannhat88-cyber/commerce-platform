export interface VietnamProvince {
  code: string;
  name: string;
  lat: number;
  lng: number;
  aliases: string[];
}

export const VIETNAM_PROVINCES: VietnamProvince[] = [
  { code: "ha-noi", name: "Hà Nội", lat: 21.0285, lng: 105.8542, aliases: ["ha noi", "hanoi", "hn", "tp ha noi"] },
  { code: "ho-chi-minh", name: "TP. Hồ Chí Minh", lat: 10.7769, lng: 106.7009, aliases: ["ho chi minh", "tp hcm", "tphcm", "hcm", "sai gon", "saigon"] },
  { code: "da-nang", name: "Đà Nẵng", lat: 16.0544, lng: 108.2022, aliases: ["da nang", "danang", "tp da nang"] },
  { code: "hai-phong", name: "Hải Phòng", lat: 20.8449, lng: 106.6881, aliases: ["hai phong", "haiphong", "tp hai phong"] },
  { code: "can-tho", name: "Cần Thơ", lat: 10.0452, lng: 105.7469, aliases: ["can tho", "cantho", "tp can tho"] },
  { code: "an-giang", name: "An Giang", lat: 10.5216, lng: 105.1259, aliases: ["an giang", "long xuyen", "chau doc"] },
  { code: "ba-ria-vung-tau", name: "Bà Rịa - Vũng Tàu", lat: 10.4114, lng: 107.1362, aliases: ["ba ria", "vung tau", "ba ria vung tau"] },
  { code: "bac-giang", name: "Bắc Giang", lat: 21.2731, lng: 106.1946, aliases: ["bac giang"] },
  { code: "bac-kan", name: "Bắc Kạn", lat: 22.1470, lng: 105.8348, aliases: ["bac kan", "bac can"] },
  { code: "bac-lieu", name: "Bạc Liêu", lat: 9.2940, lng: 105.7216, aliases: ["bac lieu"] },
  { code: "bac-ninh", name: "Bắc Ninh", lat: 21.1861, lng: 106.0763, aliases: ["bac ninh"] },
  { code: "ben-tre", name: "Bến Tre", lat: 10.2434, lng: 106.3756, aliases: ["ben tre"] },
  { code: "binh-dinh", name: "Bình Định", lat: 13.7830, lng: 109.2197, aliases: ["binh dinh", "quy nhon"] },
  { code: "binh-duong", name: "Bình Dương", lat: 11.1602, lng: 106.6708, aliases: ["binh duong", "thu dau mot", "di an", "thuan an"] },
  { code: "binh-phuoc", name: "Bình Phước", lat: 11.7512, lng: 106.7235, aliases: ["binh phuoc", "dong xoai"] },
  { code: "binh-thuan", name: "Bình Thuận", lat: 10.9289, lng: 108.1021, aliases: ["binh thuan", "phan thiet"] },
  { code: "ca-mau", name: "Cà Mau", lat: 9.1769, lng: 105.1524, aliases: ["ca mau"] },
  { code: "cao-bang", name: "Cao Bằng", lat: 22.6657, lng: 106.2579, aliases: ["cao bang"] },
  { code: "dak-lak", name: "Đắk Lắk", lat: 12.6667, lng: 108.0378, aliases: ["dak lak", "dac lac", "buon ma thuot"] },
  { code: "dak-nong", name: "Đắk Nông", lat: 12.0033, lng: 107.6876, aliases: ["dak nong", "gia nghia"] },
  { code: "dien-bien", name: "Điện Biên", lat: 21.3860, lng: 103.0230, aliases: ["dien bien", "dien bien phu"] },
  { code: "dong-nai", name: "Đồng Nai", lat: 10.9574, lng: 106.8427, aliases: ["dong nai", "bien hoa", "long thanh"] },
  { code: "dong-thap", name: "Đồng Tháp", lat: 10.4938, lng: 105.6882, aliases: ["dong thap", "cao lanh", "sa dec"] },
  { code: "gia-lai", name: "Gia Lai", lat: 13.9833, lng: 108.0000, aliases: ["gia lai", "pleiku"] },
  { code: "ha-giang", name: "Hà Giang", lat: 22.8233, lng: 104.9836, aliases: ["ha giang"] },
  { code: "ha-nam", name: "Hà Nam", lat: 20.5453, lng: 105.9122, aliases: ["ha nam", "phu ly"] },
  { code: "ha-tinh", name: "Hà Tĩnh", lat: 18.3428, lng: 105.9057, aliases: ["ha tinh"] },
  { code: "hai-duong", name: "Hải Dương", lat: 20.9373, lng: 106.3146, aliases: ["hai duong"] },
  { code: "hau-giang", name: "Hậu Giang", lat: 9.7845, lng: 105.4701, aliases: ["hau giang", "vi thanh"] },
  { code: "hoa-binh", name: "Hòa Bình", lat: 20.8133, lng: 105.3383, aliases: ["hoa binh"] },
  { code: "hung-yen", name: "Hưng Yên", lat: 20.6464, lng: 106.0511, aliases: ["hung yen"] },
  { code: "khanh-hoa", name: "Khánh Hòa", lat: 12.2388, lng: 109.1967, aliases: ["khanh hoa", "nha trang", "cam ranh"] },
  { code: "kien-giang", name: "Kiên Giang", lat: 10.0125, lng: 105.0809, aliases: ["kien giang", "rach gia", "phu quoc"] },
  { code: "kon-tum", name: "Kon Tum", lat: 14.3497, lng: 108.0005, aliases: ["kon tum"] },
  { code: "lai-chau", name: "Lai Châu", lat: 22.3964, lng: 103.4582, aliases: ["lai chau"] },
  { code: "lam-dong", name: "Lâm Đồng", lat: 11.9404, lng: 108.4583, aliases: ["lam dong", "da lat", "bao loc"] },
  { code: "lang-son", name: "Lạng Sơn", lat: 21.8537, lng: 106.7615, aliases: ["lang son"] },
  { code: "lao-cai", name: "Lào Cai", lat: 22.4856, lng: 103.9707, aliases: ["lao cai", "sa pa", "sapa"] },
  { code: "long-an", name: "Long An", lat: 10.5359, lng: 106.4137, aliases: ["long an", "tan an"] },
  { code: "nam-dinh", name: "Nam Định", lat: 20.4388, lng: 106.1621, aliases: ["nam dinh"] },
  { code: "nghe-an", name: "Nghệ An", lat: 18.6796, lng: 105.6813, aliases: ["nghe an", "tp vinh", "vinh"] },
  { code: "ninh-binh", name: "Ninh Bình", lat: 20.2506, lng: 105.9745, aliases: ["ninh binh"] },
  { code: "ninh-thuan", name: "Ninh Thuận", lat: 11.5643, lng: 108.9886, aliases: ["ninh thuan", "phan rang"] },
  { code: "phu-tho", name: "Phú Thọ", lat: 21.3227, lng: 105.4020, aliases: ["phu tho", "viet tri"] },
  { code: "phu-yen", name: "Phú Yên", lat: 13.0955, lng: 109.3209, aliases: ["phu yen", "tuy hoa"] },
  { code: "quang-binh", name: "Quảng Bình", lat: 17.4689, lng: 106.6223, aliases: ["quang binh", "dong hoi"] },
  { code: "quang-nam", name: "Quảng Nam", lat: 15.5736, lng: 108.4740, aliases: ["quang nam", "tam ky", "hoi an"] },
  { code: "quang-ngai", name: "Quảng Ngãi", lat: 15.1214, lng: 108.8044, aliases: ["quang ngai"] },
  { code: "quang-ninh", name: "Quảng Ninh", lat: 20.9599, lng: 107.0425, aliases: ["quang ninh", "ha long", "cam pha", "uong bi", "mong cai"] },
  { code: "quang-tri", name: "Quảng Trị", lat: 16.8163, lng: 107.1003, aliases: ["quang tri", "dong ha"] },
  { code: "soc-trang", name: "Sóc Trăng", lat: 9.6025, lng: 105.9739, aliases: ["soc trang"] },
  { code: "son-la", name: "Sơn La", lat: 21.3256, lng: 103.9188, aliases: ["son la"] },
  { code: "tay-ninh", name: "Tây Ninh", lat: 11.3100, lng: 106.0983, aliases: ["tay ninh"] },
  { code: "thai-binh", name: "Thái Bình", lat: 20.4463, lng: 106.3366, aliases: ["thai binh"] },
  { code: "thai-nguyen", name: "Thái Nguyên", lat: 21.5942, lng: 105.8482, aliases: ["thai nguyen"] },
  { code: "thanh-hoa", name: "Thanh Hóa", lat: 19.8067, lng: 105.7852, aliases: ["thanh hoa"] },
  { code: "thua-thien-hue", name: "Thừa Thiên Huế", lat: 16.4637, lng: 107.5909, aliases: ["thua thien hue", "tp hue", "hue"] },
  { code: "tien-giang", name: "Tiền Giang", lat: 10.3600, lng: 106.3600, aliases: ["tien giang", "my tho"] },
  { code: "tra-vinh", name: "Trà Vinh", lat: 9.9347, lng: 106.3453, aliases: ["tra vinh"] },
  { code: "tuyen-quang", name: "Tuyên Quang", lat: 21.8236, lng: 105.2142, aliases: ["tuyen quang"] },
  { code: "vinh-long", name: "Vĩnh Long", lat: 10.2537, lng: 105.9722, aliases: ["vinh long"] },
  { code: "vinh-phuc", name: "Vĩnh Phúc", lat: 21.3089, lng: 105.6049, aliases: ["vinh phuc", "vinh yen", "phuc yen"] },
  { code: "yen-bai", name: "Yên Bái", lat: 21.7168, lng: 104.8986, aliases: ["yen bai"] },
];

export function normalizeViText(input: string): string {
  return String(input || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function findProvinceByCodeOrName(input?: string | null): VietnamProvince | undefined {
  if (!input) return undefined;
  const raw = input.trim().toLowerCase();
  const byCode = VIETNAM_PROVINCES.find((p) => p.code === raw);
  if (byCode) return byCode;
  const norm = normalizeViText(input);
  if (!norm) return undefined;
  return VIETNAM_PROVINCES.find(
    (p) => normalizeViText(p.name) === norm || p.aliases.some((a) => a === norm)
  );
}

export function inferProvinceFromAddress(address?: string | null): VietnamProvince | undefined {
  const norm = normalizeViText(address || "");
  if (!norm) return undefined;
  const padded = ` ${norm} `;
  for (const p of VIETNAM_PROVINCES) {
    const normName = normalizeViText(p.name);
    if (padded.includes(` ${normName} `)) return p;
    for (const alias of p.aliases) {
      if (alias.length >= 3 && padded.includes(` ${alias} `)) return p;
    }
  }
  return undefined;
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Number((R * c).toFixed(1));
}
