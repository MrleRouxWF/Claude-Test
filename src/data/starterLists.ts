// Starter lists: beers you're likely to come across in UK pubs and shops,
// shipped with the app so there's something to look through from day one,
// even with no signal. They're read-only and never stored in the database.
//
// Put together from general knowledge, not an official source, as of late
// 2026: some beers will have changed or stopped. In December 2026 the likeliest
// casualties were checked against trade news, and beers from closed breweries
// (Magic Rock, Fourpure) or that seem to have stopped (Dead Pony Club, Yakima
// Red, cask Chiswick Bitter) were taken out. Names are as usually seen
// on the pump clip or can. ABV is given only where it's well established;
// it's left empty where cask and bottle differ or it isn't certain, so
// whoever logs the beer fills it in from the pump clip.
//
// To correct or add a beer: one per line, "Brewery | Beer | Style | ABV".
// Style and ABV may be left empty; a style must be one from
// src/lib/styles.ts. tests/unit/starter.test.ts checks every line.

export interface StarterSource {
  /** part of the list's id (starter-<slug>), used in the app's links: keep it as it is */
  slug: string;
  name: string;
  note: string;
  text: string;
}

export const STARTER_SOURCES: StarterSource[] = [
  {
    slug: 'cask',
    name: 'Cask classics',
    note: 'Traditional British ales you’re likely to find on handpull.',
    text: `
Sharp's | Doom Bar | Amber Ale | 4.0
Timothy Taylor | Landlord | Pale Ale | 4.3
Timothy Taylor | Boltmaker | Bitter | 4.0
Timothy Taylor | Golden Best | Mild | 3.5
Fuller's | London Pride | Best Bitter | 4.1
Fuller's | ESB | ESB | 5.5
Fuller's | Oliver's Island | Golden Ale | 4.5
Fuller's | Seafarers | Bitter | 3.6
St Austell | Tribute | Pale Ale | 4.2
St Austell | Proper Job | IPA | 4.5
St Austell | HSD | ESB | 5.0
Greene King | IPA | Bitter | 3.6
Greene King | Abbot Ale | Best Bitter | 5.0
Greene King | Old Speckled Hen | Best Bitter |
Marston's | Pedigree | Pale Ale | 4.5
Wychwood | Hobgoblin Ruby | Red Ale |
Wells | Bombardier | Best Bitter |
Black Sheep | Best Bitter | Best Bitter | 3.8
Black Sheep | Black Sheep Ale | Best Bitter | 4.4
Black Sheep | Riggwelter | Old Ale |
Theakston | Best Bitter | Bitter | 3.8
Theakston | Old Peculier | Old Ale | 5.6
Theakston | XB | Best Bitter | 4.5
Theakston | Lightfoot | Bitter | 4.1
Samuel Smith | Old Brewery Bitter | Bitter | 4.0
Samuel Smith | Taddy Porter | Porter | 5.0
Samuel Smith | Oatmeal Stout | Oatmeal Stout | 5.0
Samuel Smith | Nut Brown Ale | Brown Ale | 5.0
Samuel Smith | India Ale | IPA | 5.0
Samuel Smith | Yorkshire Stingo | Old Ale | 8.0
Harvey's | Sussex Best Bitter | Best Bitter | 4.0
Harvey's | Old Ale | Old Ale | 3.6
Adnams | Southwold Bitter | Bitter | 3.7
Adnams | Ghost Ship | Pale Ale | 4.5
Adnams | Broadside | Best Bitter |
Adnams | Lighthouse | Bitter | 3.4
Wadworth | 6X | Best Bitter | 4.3
Hook Norton | Old Hooky | Best Bitter | 4.6
Hook Norton | Hooky | Bitter | 3.5
Shepherd Neame | Spitfire | Best Bitter |
Shepherd Neame | Bishops Finger | ESB |
Shepherd Neame | Master Brew | Bitter | 3.7
Badger | Tanglefoot | Golden Ale |
Brains | SA | Best Bitter | 4.2
Brains | Bitter | Bitter | 3.7
Robinsons | Trooper | Best Bitter | 4.7
Robinsons | Unicorn | Best Bitter |
Robinsons | Old Tom | Old Ale | 8.5
Batemans | XXXB | Best Bitter | 4.8
Everards | Tiger | Best Bitter | 4.2
Jennings | Cumberland Ale | Golden Ale | 4.0
Jennings | Sneck Lifter | Old Ale | 5.1
Joseph Holt | Bitter | Bitter | 4.0
Bathams | Best Bitter | Best Bitter | 4.3
Hobsons | Town Crier | Golden Ale | 4.5
Wye Valley | Butty Bach | Golden Ale | 4.5
Wye Valley | HPA | Pale Ale | 4.0
Salopian | Oracle | Golden Ale | 4.0
Purity | Pure UBU | Amber Ale | 4.5
Purity | Mad Goose | Pale Ale | 4.2
Butcombe | Original | Bitter | 4.0
Otter | Otter Bitter | Bitter | 3.6
Exmoor | Gold | Golden Ale | 4.5
Hogs Back | TEA | Best Bitter | 4.2
Oakham | Citra | Pale Ale | 4.2
Oakham | JHB | Golden Ale | 3.8
Dark Star | Hophead | Golden Ale | 3.8
Hop Back | Summer Lightning | Golden Ale | 5.0
Rooster's | Yankee | Pale Ale | 4.3
Kelham Island | Pale Rider | Pale Ale | 5.2
Moorhouse's | Pendle Witches Brew | Best Bitter | 5.1
Moorhouse's | Blond Witch | Golden Ale | 4.5
Titanic | Plum Porter | Flavoured Porter | 4.9
Thornbridge | Lord Marples | Bitter | 4.0
Woodforde's | Wherry | Bitter | 3.8
Woodforde's | Nelson's Revenge | Best Bitter | 4.5
Castle Rock | Harvest Pale | Pale Ale | 3.8
Caledonian | Deuchars IPA | Golden Ale | 3.8
Orkney | Dark Island | Scotch Ale | 4.6
Harviestoun | Bitter & Twisted | Golden Ale | 4.2
Harviestoun | Schiehallion | Lager | 4.8
Harviestoun | Old Engine Oil | Porter | 6.0
Fyne Ales | Jarl | Golden Ale | 3.8
Arkell's | 3B | Bitter | 4.0
Young's | Original | Bitter | 3.7
Banks's | Amber Bitter | Bitter | 3.8
`,
  },
  {
    slug: 'craft',
    name: 'Craft favourites',
    note: 'Core beers from UK craft breweries, in cans, bottles and on keg.',
    text: `
Thornbridge | Jaipur | IPA | 5.9
Thornbridge | AM:PM | Session IPA | 4.5
Thornbridge | Wild Swan | Pale Ale | 3.5
Thornbridge | Kipling | Pale Ale | 5.2
Thornbridge | Halcyon | Double IPA | 7.4
Thornbridge | Lukas | Helles | 4.2
BrewDog | Punk IPA | IPA | 5.4
BrewDog | Hazy Jane | Hazy IPA | 5.0
BrewDog | Lost Lager | Pilsner | 4.5
BrewDog | Elvis Juice | IPA | 6.5
BrewDog | Wingman | Session IPA | 4.3
Beavertown | Neck Oil | Session IPA | 4.3
Beavertown | Gamma Ray | Pale Ale | 5.4
Beavertown | Lupuloid | IPA | 6.7
Beavertown | Smog Rocket | Porter | 5.4
Camden Town | Hells Lager | Helles | 4.6
Camden Town | Pale Ale | Pale Ale | 4.0
Northern Monk | Faith | Pale Ale | 5.4
Northern Monk | New World IPA | IPA | 6.2
Northern Monk | Eternal | Session IPA | 4.1
Buxton | Axe Edge | IPA | 6.8
Buxton | Moor Top | Pale Ale | 3.6
Buxton | SPA | Pale Ale | 4.1
Marble | Pint | Pale Ale | 3.9
Marble | Manchester Bitter | Bitter | 4.2
Marble | Lagonda | IPA | 5.0
Marble | Earl Grey IPA | IPA | 6.8
Moor | So'Hop | Pale Ale | 4.1
Moor | Revival | Pale Ale | 3.8
Siren | Broken Dream | Stout | 6.5
Siren | Lumina | Session IPA | 4.2
Siren | Soundwave | IPA | 5.6
Tiny Rebel | Cwtch | Red Ale | 4.6
Tiny Rebel | Clwb Tropicana | IPA | 5.5
Vocation | Heart & Soul | Session IPA | 4.4
Vocation | Life & Death | IPA | 6.5
Five Points | Pale | Pale Ale | 4.4
Five Points | Railway Porter | Porter | 4.8
The Kernel | Table Beer | Table Beer |
The Kernel | Export Stout London 1890 | Imperial Stout |
Verdant | Lightbulb | Pale Ale | 4.5
Verdant | Even Sharks Need Water | Hazy IPA | 6.5
Deya | Steady Rolling Man | Pale Ale | 5.2
Track | Sonoma | Pale Ale | 3.8
Wylam | Jakehead | IPA | 6.3
Wiper and True | Milk Shake | Milk Stout | 5.3
Kirkstall | Three Swords | Pale Ale | 4.5
Kirkstall | Dissolution Extra IPA | IPA | 6.0
Saltaire | Blonde | Blonde | 4.0
Brew York | Tonkoko | Milk Stout | 4.3
Williams Bros | Joker IPA | IPA | 5.0
Innis & Gunn | Original | Scotch Ale | 6.6
Lost and Grounded | Keller Pils | Pilsner | 4.8
Gipsy Hill | Hepcat | Session IPA | 4.6
Cromarty | Happy Chappy | Golden Ale | 4.1
Burning Sky | Plateau | Pale Ale | 3.5
Meantime | London Lager | Lager | 4.5
Meantime | London Pale Ale | Pale Ale | 4.3
Bristol Beer Factory | Southville Hop | IPA | 6.5
`,
  },
  {
    slug: 'on-tap',
    name: 'On the bar',
    note: 'Lagers, stouts and smooth beers on the bar in most pubs.',
    text: `
Guinness | Guinness Draught | Irish Stout | 4.2
Guinness | Guinness Foreign Extra Stout | Foreign Extra Stout | 7.5
Guinness | Hop House 13 | Lager | 4.1
Murphy's | Murphy's Irish Stout | Irish Stout | 4.0
Beamish | Beamish Irish Stout | Irish Stout | 4.1
Kilkenny | Kilkenny | Red Ale | 4.3
Smithwick's | Smithwick's Red Ale | Red Ale | 3.8
John Smith's | John Smith's Extra Smooth | Bitter | 3.6
Carling | Carling | Lager |
Foster's | Foster's | Lager |
Stella Artois | Stella Artois | Lager |
Peroni | Peroni Nastro Azzurro | Lager |
Birra Moretti | Birra Moretti | Lager | 4.6
Madri | Madri Excepcional | Lager | 4.6
Heineken | Heineken | Lager |
Amstel | Amstel | Lager |
Coors | Coors | Lager |
Carlsberg | Carlsberg Pilsner | Pilsner |
Kronenbourg | Kronenbourg 1664 | Lager |
San Miguel | San Miguel | Lager |
Estrella Damm | Estrella Damm | Lager | 4.6
Corona | Corona Extra | Lager | 4.5
Budweiser | Budweiser | Lager |
Beck's | Beck's | Pilsner |
Staropramen | Staropramen | Lager |
Pilsner Urquell | Pilsner Urquell | Czech Pilsner | 4.4
Budvar | Budvar Original | Lager | 5.0
Asahi | Asahi Super Dry | Lager |
Kirin | Kirin Ichiban | Lager |
Tiger | Tiger | Lager |
Cobra | Cobra | Lager |
Kingfisher | Kingfisher | Lager |
Brooklyn | Brooklyn Lager | Lager | 5.2
Goose Island | Goose IPA | IPA | 5.9
Blue Moon | Blue Moon | Witbier |
Desperados | Desperados | Lager | 5.9
Cruzcampo | Cruzcampo | Lager |
Mahou | Mahou Cinco Estrellas | Lager | 5.5
Tennent's | Tennent's Lager | Lager |
Grolsch | Grolsch Premium Lager | Lager |
Modelo | Modelo Especial | Lager | 4.5
Efes | Efes Pilsener | Pilsner | 5.0
`,
  },
  {
    slug: 'world',
    name: 'World beers',
    note: 'Belgian, German, Czech and American beers from supermarkets and bottle shops.',
    text: `
Duvel | Duvel | Belgian Golden Strong | 8.5
Chimay | Chimay Blue | Belgian Dark Strong | 9.0
Chimay | Chimay Red | Dubbel | 7.0
Chimay | Chimay Tripel | Tripel | 8.0
Westmalle | Westmalle Dubbel | Dubbel | 7.0
Westmalle | Westmalle Tripel | Tripel | 9.5
Rochefort | Rochefort 8 | Belgian Dark Strong | 9.2
Rochefort | Rochefort 10 | Quadrupel | 11.3
Orval | Orval | | 6.2
La Trappe | La Trappe Quadrupel | Quadrupel | 10.0
St Bernardus | St Bernardus Abt 12 | Quadrupel | 10.0
Delirium | Delirium Tremens | Belgian Golden Strong | 8.5
Bosteels | Pauwel Kwak | Belgian Strong | 8.4
Bosteels | Tripel Karmeliet | Tripel | 8.4
Leffe | Leffe Blonde | Belgian Blonde | 6.6
Leffe | Leffe Brune | Dubbel | 6.5
Hoegaarden | Hoegaarden | Witbier |
De Halve Maan | Brugse Zot Blond | Belgian Blonde | 6.0
Achouffe | La Chouffe | Belgian Blonde | 8.0
Gulden Draak | Gulden Draak | Belgian Dark Strong | 10.5
Lindemans | Lindemans Kriek | Fruit Lambic | 3.5
Lindemans | Lindemans Framboise | Fruit Lambic | 2.5
Rodenbach | Rodenbach Grand Cru | Flanders Red | 6.0
Verhaeghe | Duchesse de Bourgogne | Flanders Red | 6.2
Dupont | Saison Dupont | Saison | 6.5
Jupiler | Jupiler | Lager | 5.2
Erdinger | Erdinger Weissbier | Hefeweizen | 5.3
Erdinger | Erdinger Dunkel | Dunkelweizen | 5.3
Paulaner | Paulaner Hefe-Weissbier | Hefeweizen | 5.5
Paulaner | Salvator | Doppelbock | 7.9
Weihenstephaner | Hefeweissbier | Hefeweizen | 5.4
Weihenstephaner | Vitus | Weizenbock | 7.7
Franziskaner | Hefe-Weissbier | Hefeweizen | 5.0
Augustiner | Lagerbier Hell | Helles | 5.2
Spaten | Münchner Hell | Helles | 5.2
Bitburger | Bitburger Premium Pils | German Pilsner | 4.8
Warsteiner | Warsteiner Premium Pilsener | German Pilsner | 4.8
Krombacher | Krombacher Pils | German Pilsner | 4.8
Schlenkerla | Aecht Schlenkerla Rauchbier Märzen | Smoked Beer | 5.1
Ayinger | Celebrator | Doppelbock | 6.7
Köstritzer | Köstritzer Schwarzbier | Schwarzbier | 4.8
Sierra Nevada | Pale Ale | Pale Ale | 5.6
Lagunitas | Lagunitas IPA | IPA | 6.2
Founders | All Day IPA | Session IPA | 4.7
Stone | Stone IPA | IPA | 6.9
Coopers | Coopers Pale Ale | Pale Ale | 4.5
Mythos | Mythos | Lager | 4.7
Tsingtao | Tsingtao | Lager | 4.7
Singha | Singha | Lager | 5.0
Red Stripe | Red Stripe | Lager |
`,
  },
  {
    slug: 'alcohol-free',
    name: 'Alcohol-free',
    note: 'Beers of 0.5% and under. They count towards the total only if your rules include alcohol-free beers.',
    text: `
Lucky Saint | Unfiltered Lager | Lager | 0.5
Guinness | Guinness 0.0 | Irish Stout | 0.0
Heineken | Heineken 0.0 | Lager | 0.0
Peroni | Peroni Nastro Azzurro 0.0 | Lager | 0.0
Corona | Corona Cero | Lager | 0.0
Budweiser | Budweiser Zero | Lager | 0.0
Stella Artois | Stella Artois 0.0 | Lager | 0.0
San Miguel | San Miguel 0,0 | Lager | 0.0
Bavaria | Bavaria 0.0 | Lager | 0.0
Leffe | Leffe Blonde 0.0 | Belgian Blonde | 0.0
BrewDog | Punk AF | IPA | 0.5
BrewDog | Lost AF | Lager | 0.5
BrewDog | Nanny State | Pale Ale | 0.5
Big Drop | Galactic Milk Stout | Milk Stout | 0.5
Big Drop | Pine Trail Pale Ale | Pale Ale | 0.5
Athletic Brewing | Run Wild IPA | IPA | 0.5
Athletic Brewing | Free Wave Hazy IPA | Hazy IPA | 0.5
Erdinger | Erdinger Alkoholfrei | Wheat Beer | 0.5
Adnams | Ghost Ship 0.5% | Pale Ale | 0.5
Beavertown | Lazer Crush | Pale Ale | 0.3
`,
  },
  {
    slug: 'cider',
    name: 'Cider',
    note: 'They count towards the total only if your rules include cider.',
    text: `
Thatchers | Thatchers Gold | Cider | 4.8
Thatchers | Thatchers Haze | Cider | 4.5
Thatchers | Thatchers Katy | Cider | 7.4
Thatchers | Thatchers Rosé | Cider | 4.0
Aspall | Aspall Draught | Cider | 5.5
Westons | Old Rosie | Cider | 7.3
Westons | Henry Westons Vintage | Cider | 8.2
Westons | Stowford Press | Cider | 4.5
Westons | Wyld Wood Organic | Cider | 6.0
Strongbow | Strongbow Original | Cider |
Strongbow | Strongbow Dark Fruit | Fruit Cider | 4.0
Magners | Magners Original | Cider | 4.5
Bulmers | Bulmers Original | Cider |
Kopparberg | Kopparberg Strawberry & Lime | Fruit Cider | 4.0
Kopparberg | Kopparberg Mixed Fruit | Fruit Cider | 4.0
Rekorderlig | Rekorderlig Strawberry-Lime | Fruit Cider | 4.0
Old Mout | Old Mout Kiwi & Lime | Fruit Cider | 4.0
Old Mout | Old Mout Berries & Cherries | Fruit Cider | 4.0
`,
  },
];
