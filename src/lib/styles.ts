// Beer styles offered when adding a beer. Grouped into families so charts
// stay readable (one bar per family, not forty).

export interface StyleFamily {
  family: string;
  styles: string[];
}

export const STYLE_FAMILIES: StyleFamily[] = [
  {
    family: 'Lager',
    styles: [
      'Lager', 'Pilsner', 'Czech Pilsner', 'German Pilsner', 'Italian Pilsner', 'Helles', 'Kellerbier', 'Kölsch', 'Altbier',
      'Vienna Lager', 'Märzen', 'Festbier', 'India Pale Lager', 'Dark Lager', 'Dunkel', 'Schwarzbier', 'Bock', 'Doppelbock',
    ],
  },
  {
    family: 'Pale & IPA',
    styles: [
      'Pale Ale', 'Hazy Pale Ale', 'Extra Pale Ale', 'Table Beer', 'Session IPA', 'IPA', 'English IPA', 'West Coast IPA',
      'New Zealand IPA', 'Hazy IPA', 'Oat Cream IPA', 'Fruited IPA', 'Milkshake IPA', 'Cold IPA', 'Black IPA', 'Red IPA',
      'Rye IPA', 'White IPA', 'Belgian IPA', 'Brut IPA', 'Sour IPA', 'Double IPA', 'Hazy Double IPA', 'Triple IPA',
    ],
  },
  {
    family: 'British ale',
    styles: [
      'Bitter', 'Best Bitter', 'ESB', 'Golden Ale', 'Blonde', 'Mild', 'Brown Ale', 'Amber Ale', 'Red Ale', 'Old Ale',
      'Winter Warmer', 'Scottish Ale', 'Scotch Ale',
    ],
  },
  {
    family: 'Stout & porter',
    styles: [
      'Stout', 'Irish Stout', 'Milk Stout', 'Oatmeal Stout', 'Oyster Stout', 'Coffee Stout', 'Chocolate Stout',
      'Flavoured Stout', 'White Stout', 'Pastry Stout', 'Foreign Extra Stout', 'Imperial Stout', 'Barrel-Aged Stout',
      'Porter', 'Flavoured Porter', 'Imperial Porter', 'Baltic Porter',
    ],
  },
  { family: 'Wheat', styles: ['Wheat Beer', 'Hefeweizen', 'Dunkelweizen', 'Weizenbock', 'Witbier'] },
  {
    family: 'Sour & wild',
    styles: [
      'Sour', 'Fruited Sour', 'Smoothie Sour', 'Gose', 'Berliner Weisse', 'Lambic', 'Gueuze', 'Fruit Lambic', 'Flanders Red',
      'Oud Bruin', 'Wild Ale',
    ],
  },
  {
    family: 'Belgian',
    styles: [
      'Belgian Pale Ale', 'Belgian Blonde', 'Saison', 'Bière de Garde', 'Dubbel', 'Tripel', 'Quadrupel', 'Belgian Strong',
      'Belgian Golden Strong', 'Belgian Dark Strong', 'Belgian Fruit Beer',
    ],
  },
  { family: 'Strong & specialty', styles: ['Barley Wine', 'Fruit Beer', 'Honey Beer', 'Smoked Beer', 'Spiced Beer', 'Other'] },
  { family: 'Cider & perry', styles: ['Cider', 'Fruit Cider', 'Perry'] },
];

/**
 * Other names a style goes by, shown beside it in the style list so nobody
 * hunts for “NEIPA” and adds it as something else. Each one also reads as that
 * style when typed or pasted (STYLE_WORDS in lists.ts; a test checks).
 */
export const STYLE_AKA: Record<string, string> = {
  Kellerbier: 'zwickel',
  'Vienna Lager': 'amber lager',
  Märzen: 'Oktoberfest',
  'India Pale Lager': 'IPL',
  'Hazy Pale Ale': 'NEPA',
  'Extra Pale Ale': 'XPA',
  'Hazy IPA': 'NEIPA',
  'Black IPA': 'CDA',
  'White IPA': 'wheat IPA',
  'Double IPA': 'DIPA',
  'Hazy Double IPA': 'hazy DIPA',
  'Triple IPA': 'TIPA',
  ESB: 'extra special bitter',
  'Red Ale': 'Irish red',
  'Scotch Ale': 'wee heavy',
  'Irish Stout': 'dry stout',
  'Milk Stout': 'sweet stout',
  'White Stout': 'golden stout',
  'Imperial Stout': 'RIS',
  Hefeweizen: 'weissbier',
  Witbier: 'Belgian white',
  'Smoothie Sour': 'pastry sour',
  'Fruit Lambic': 'kriek, framboise',
  'Wild Ale': 'brett',
  Quadrupel: 'quad',
  'Smoked Beer': 'rauchbier',
};

/** “Hazy IPA (NEIPA)”: a style as the style list shows it. */
export const styleLabel = (style: string) => (STYLE_AKA[style] ? `${style} (${STYLE_AKA[style]})` : style);

export const ALL_STYLES: string[] = STYLE_FAMILIES.flatMap((f) => f.styles);

const familyByStyle = new Map<string, string>(
  STYLE_FAMILIES.flatMap((f) => f.styles.map((s) => [s.toLowerCase(), f.family] as const)),
);

export function styleFamily(style: string | null | undefined): string {
  if (!style) return 'Unknown';
  return familyByStyle.get(style.toLowerCase()) ?? 'Strong & specialty';
}

/** Cider, fruit cider and perry: everything in the cider family (for the “count cider” rule). */
export const isCider = (style: string | null | undefined) => !!style && familyByStyle.get(style.toLowerCase()) === 'Cider & perry';

/** 0.5% and under is alcohol-free in the UK. Unknown ABV counts as alcoholic. */
export const isAlcoholFree = (abv: number | null | undefined) => abv != null && abv <= 0.5;

export interface Measure {
  key: string;
  label: string;
  ml: number;
  serve?: 'can' | 'bottle';
}

/** A UK pint. Stats measure what was drunk in pints’ worth: a third is 0.3. */
export const PINT_ML = 568;

export const MEASURES: Measure[] = [
  { key: 'pint', label: 'Pint', ml: PINT_ML },
  { key: 'two_thirds', label: '⅔', ml: 379 },
  { key: 'half', label: 'Half', ml: 284 },
  { key: 'third', label: 'Third', ml: 189 },
  { key: 'taster', label: 'Taster', ml: 100 },
  { key: 'can330', label: '330 can', ml: 330, serve: 'can' },
  { key: 'can440', label: '440 can', ml: 440, serve: 'can' },
  { key: 'bottle330', label: '330 bottle', ml: 330, serve: 'bottle' },
  { key: 'bottle500', label: '500 bottle', ml: 500, serve: 'bottle' },
];

export function measureLabel(ml: number): string {
  const m = MEASURES.find((x) => x.ml === ml);
  return m ? m.label : `${ml} ml`;
}

/** UK units = ml × ABV% ÷ 1000 */
export const units = (ml: number, abv: number | null | undefined) => (abv == null ? 0 : (ml * abv) / 1000);
