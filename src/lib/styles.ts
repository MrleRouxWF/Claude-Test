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
      'Lager', 'Pilsner', 'Helles', 'Kellerbier', 'Kölsch', 'Vienna Lager', 'Märzen', 'Festbier', 'India Pale Lager',
      'Dark Lager', 'Dunkel', 'Schwarzbier', 'Bock', 'Doppelbock',
    ],
  },
  {
    family: 'Pale & IPA',
    styles: [
      'Pale Ale', 'Hazy Pale Ale', 'Extra Pale Ale', 'Session IPA', 'IPA', 'English IPA', 'West Coast IPA', 'Hazy IPA',
      'Cold IPA', 'Black IPA', 'Red IPA', 'Rye IPA', 'White IPA', 'Belgian IPA', 'Brut IPA', 'Milkshake IPA', 'Sour IPA',
      'Double IPA', 'Hazy Double IPA', 'Triple IPA',
    ],
  },
  {
    family: 'British ale',
    styles: ['Bitter', 'Best Bitter', 'ESB', 'Golden Ale', 'Blonde', 'Mild', 'Brown Ale', 'Amber Ale', 'Red Ale', 'Old Ale', 'Scottish Ale', 'Scotch Ale'],
  },
  {
    family: 'Stout & porter',
    styles: ['Stout', 'Milk Stout', 'Oatmeal Stout', 'Coffee Stout', 'Pastry Stout', 'Imperial Stout', 'Barrel-Aged Stout', 'Porter', 'Baltic Porter'],
  },
  { family: 'Wheat', styles: ['Wheat Beer', 'Hefeweizen', 'Dunkelweizen', 'Weizenbock', 'Witbier'] },
  {
    family: 'Sour & wild',
    styles: ['Sour', 'Fruited Sour', 'Gose', 'Berliner Weisse', 'Lambic', 'Gueuze', 'Fruit Lambic', 'Flanders Red', 'Oud Bruin', 'Wild Ale'],
  },
  { family: 'Belgian', styles: ['Belgian Pale Ale', 'Belgian Blonde', 'Saison', 'Bière de Garde', 'Dubbel', 'Tripel', 'Quadrupel', 'Belgian Strong'] },
  { family: 'Strong & specialty', styles: ['Barley Wine', 'Fruit Beer', 'Smoked Beer', 'Spiced Beer', 'Other'] },
  { family: 'Cider & perry', styles: ['Cider', 'Fruit Cider', 'Perry'] },
];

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
