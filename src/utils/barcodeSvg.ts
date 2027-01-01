// Pure TypeScript Code-128B SVG barcode generator (zero dependencies, crisp vector output for thermal printers)

const CODE128_PATTERNS: string[] = [
  '11011001100','11001101100','11001100110','10010011000','10010001100','10001001100','10011001000','10011000100',
  '10001100100','11001001000','11001000100','11000100100','10110011100','10011011100','10011001110','10111001100',
  '10011101100','10011100110','11001110010','11001011100','11001001110','11011100100','11001110100','11101101110',
  '11101001100','11100101100','11100100110','11101100100','11100110100','11100110010','11011011000','11011000110',
  '11000110110','10100011000','10001011000','10001000110','10110001000','10001101000','10001100010','11010001000',
  '11000101000','11000100010','10110111000','10110001110','10001101110','10111011000','10111000110','10001110110',
  '11101110110','11010001110','11000101110','11011101000','11011100010','11011101110','11101011000','11101000110',
  '11100010110','11101101000','11101100010','11100011010','11101111010','11001000010','11110001010','10100110000',
  '10100001100','10010110000','10010000110','10000101100','10000100110','10110010000','10110000100','10011010000',
  '10011000010','10000110100','10000110010','11000010010','11001010000','11110111010','11000010100','10001111010',
  '10100111100','10010111100','10010011110','10111100100','10011110100','10011110010','11110100100','11110010100',
  '11110010010','11011011110','11011110110','11110110110','10101111000','10100011110','10001011110','10111101000',
  '10111100010','11110101000','11110100010','10111011110','10111101110','11101011110','11110101110','11010000100',
  '11010010000','11010011100','1100011101011'
];

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function isCode128AsciiSafe(text: string): boolean {
  const s = String(text || '').trim();
  return s.length > 0 && /^[\x20-\x7E]+$/.test(s);
}

export function encodeCode128Bits(text: string): string {
  const safe = String(text || '000000').replace(/[^\x20-\x7E]/g, '') || '000000';
  const startCode = 104; // Code B
  const codes: number[] = [startCode];
  let checksum = startCode;

  for (let i = 0; i < safe.length; i++) {
    const val = safe.charCodeAt(i) - 32;
    codes.push(val);
    checksum += val * (i + 1);
  }
  codes.push(checksum % 103);
  codes.push(106); // Stop

  return codes.map((c) => CODE128_PATTERNS[c] || '').join('');
}

export function generateBarcodeSvgString(value: string, heightMm = 10): string {
  const bits = encodeCode128Bits(value);
  const quiet = 6;
  const totalWidth = bits.length + quiet * 2;
  const rects: string[] = [];

  let i = 0;
  while (i < bits.length) {
    if (bits[i] === '1') {
      let len = 1;
      while (i + len < bits.length && bits[i + len] === '1') len++;
      rects.push(`<rect x="${i + quiet}" y="0" width="${len}" height="40" fill="#000"/>`);
      i += len;
    } else {
      i++;
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalWidth} 40" preserveAspectRatio="none" style="width:100%;height:${heightMm}mm;display:block;background:#fff;">${rects.join('')}</svg>`;
}

export interface BarcodeLabelSettings {
  topMarginMm: number;
  leftMarginMm: number;
  barcodeHeightMm: number;
  labelWidthMm: number;
  gapMm: number;
  showName: boolean;
  showPrice: boolean;
  showCode: boolean;
  fontFamily: string;
  codeSource: 'barcode' | 'sku';
  priceSource: 'retail' | 'wholesale' | 'superWholesale' | 'minPrice';
  titleFontSize: number;
  nameFontSize: number;
  codeFontSize: number;
  priceFontSize: number;
  doubleHorizontal: boolean;
  doubleVertical: boolean;
  priceIncludesVat: boolean;
  twoLineName: boolean;
  printerLabel: string;
}

export const BARCODE_SETTINGS_KEY = 'osama_erp_barcode_settings_v1';

export const DEFAULT_BARCODE_SETTINGS: BarcodeLabelSettings = {
  topMarginMm: 0,
  leftMarginMm: 0,
  barcodeHeightMm: 10,
  labelWidthMm: 25,
  gapMm: 1,
  showName: true,
  showPrice: true,
  showCode: true,
  fontFamily: 'Tahoma',
  codeSource: 'barcode',
  priceSource: 'retail',
  titleFontSize: 6,
  nameFontSize: 6,
  codeFontSize: 6,
  priceFontSize: 6,
  doubleHorizontal: false,
  doubleVertical: false,
  priceIncludesVat: true,
  twoLineName: false,
  printerLabel: 'الطابعة الحرارية الافتراضية',
};

export function loadBarcodeSettings(): BarcodeLabelSettings {
  try {
    const raw = localStorage.getItem(BARCODE_SETTINGS_KEY);
    if (!raw) return DEFAULT_BARCODE_SETTINGS;
    return { ...DEFAULT_BARCODE_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_BARCODE_SETTINGS;
  }
}

export function saveBarcodeSettings(next: BarcodeLabelSettings): void {
  try {
    localStorage.setItem(BARCODE_SETTINGS_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
}
