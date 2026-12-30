import { describe, expect, it } from 'vitest';
import { pints, pintsText } from '../../src/lib/format';
import { computeStats, currentSeason, emptySeason, inSeason, previewLog, ruleCheck, type StatsInput } from '../../src/lib/stats';
import { beer, byId, log, profile, settings, venue } from './fixtures';

const J = 'u-jamie';
const S = 'u-sam';
const A = 'u-alex';
const people = [profile(J, 'Jamie', 1), profile(S, 'Sam', 2), profile(A, 'Alex', 3)];

const punk = beer('b-punk', 'Punk IPA', 'BrewDog');
const table = beer('b-table', 'Table Beer', 'The Kernel', { abv: 3 });
const stout = beer('b-stout', 'London Black', 'The Kernel', { style: 'Stout', abv: 6.2 });
const cider = beer('b-cider', 'Dry Cider', 'Westons', { style: 'Cider', abv: 5 });
const af = beer('b-af', 'Free Damm', 'Damm', { style: 'Lager', abv: 0 });

function input(logs: StatsInput['logs'], over: Partial<StatsInput> = {}): StatsInput {
  return {
    settings: settings(),
    profiles: people,
    beers: byId([punk, table, stout, cider, af]),
    venues: {},
    logs,
    season: 'challenge',
    now: new Date('2027-01-11T12:00:00Z'),
    ...over,
  };
}

describe('ruleCheck', () => {
  const s = settings({ photo_required: true, count_cider: false, count_alcohol_free: false, min_volume_ml: 189 });
  const ok = { photo_path: 'x.jpg', volume_ml: 568 };

  it('passes a normal pint with a photo', () => {
    expect(ruleCheck(ok, punk, s)).toBeNull();
  });
  it('needs a photo when the rules say so', () => {
    expect(ruleCheck({ ...ok, photo_path: null }, punk, s)).toBe('no_photo');
    expect(ruleCheck({ ...ok, photo_path: null }, punk, settings({ photo_required: false }))).toBeNull();
  });
  it('can rule out cider and alcohol-free', () => {
    expect(ruleCheck(ok, cider, s)).toBe('cider');
    expect(ruleCheck(ok, af, s)).toBe('alcohol_free');
    expect(ruleCheck(ok, beer('b-x', 'Nanny State', 'BrewDog', { abv: 0.5 }), s)).toBe('alcohol_free');
    expect(ruleCheck(ok, beer('b-y', 'Mystery', 'Unknown', { abv: null }), s)).toBeNull();
  });
  it('checks the smallest measure, inclusive', () => {
    expect(ruleCheck({ ...ok, volume_ml: 100 }, punk, s)).toBe('too_small');
    expect(ruleCheck({ ...ok, volume_ml: 189 }, punk, s)).toBeNull();
  });
});

describe('seasons', () => {
  const s = settings();
  it('splits practice from the challenge at the start time', () => {
    expect(inSeason('2026-12-31T23:59:59Z', s, 'practice')).toBe(true);
    expect(inSeason('2026-12-31T23:59:59Z', s, 'challenge')).toBe(false);
    expect(inSeason('2027-01-01T00:00:00Z', s, 'challenge')).toBe(true);
    expect(inSeason('2028-01-01T00:00:00Z', s, 'challenge')).toBe(false);
  });
  it('knows which season it is now', () => {
    expect(currentSeason(s, Date.parse('2026-12-07T12:00:00Z'))).toBe('practice');
    expect(currentSeason(s, Date.parse('2027-03-01T12:00:00Z'))).toBe('challenge');
  });
  it('with nothing logged, says the challenge hasn’t started only until it has', () => {
    expect(emptySeason(s, 'challenge', Date.parse('2026-12-31T23:59:59Z'))).toEqual({
      title: 'The challenge hasn’t started yet',
      body: 'Counting starts 1 Jan.',
    });
    // from midnight until the first log: started, nothing logged
    expect(emptySeason(s, 'challenge', Date.parse('2027-01-01T00:00:00Z'))).toEqual({ title: 'Nothing logged yet', body: 'Counting started 1 Jan.' });
    expect(emptySeason(s, 'practice', Date.parse('2027-01-01T00:05:00Z')).title).toBe('No practice logs');
    // the start day is the group's: midnight in London in summer is 23:00 the day before in UTC
    const summer = settings({ starts_at: '2027-05-31T23:00:00Z' });
    expect(emptySeason(summer, 'challenge', Date.parse('2027-05-01T12:00:00Z')).body).toBe('Counting starts 1 Jun.');
  });
});

describe('unique beers and first finds', () => {
  const logs = [
    log(J, punk.id, '2027-01-02T20:00:00Z', { rating: 8 }),
    log(S, punk.id, '2027-01-02T21:00:00Z', { rating: 6 }),
    log(S, table.id, '2027-01-03T19:00:00Z'),
    log(A, stout.id, '2027-01-04T19:00:00Z', { photo_path: null, thumb_path: null }), // no photo: doesn't count
    log(J, stout.id, '2027-01-05T19:00:00Z'), // so this is the stout's first find
    log(J, punk.id, '2027-01-06T19:00:00Z'), // a repeat
    log(A, table.id, '2027-01-06T20:00:00Z', { deleted_at: '2027-01-06T21:00:00Z' }), // deleted
  ];
  const st = computeStats(input(logs));
  const person = (id: string) => st.people.find((p) => p.profile.id === id)!;

  it('counts each beer once for the group, whoever drank it', () => {
    expect(st.groupUniques).toBe(3);
    expect(st.firstFind.get(punk.id)!.log.user_id).toBe(J);
    expect(st.firstFind.get(table.id)!.log.user_id).toBe(S);
  });
  it('gives the find to the first log that counts', () => {
    expect(st.firstFind.get(stout.id)!.log.user_id).toBe(J);
  });
  it('numbers finds in order', () => {
    expect(st.uniqueNumber.get(logs[0].id)).toBe(1);
    expect(st.uniqueNumber.get(logs[2].id)).toBe(2);
    expect(st.uniqueNumber.get(logs[4].id)).toBe(3);
    expect(st.uniqueNumber.has(logs[1].id)).toBe(false);
  });
  it('counts drinks, uniques, finds and exclusives per person', () => {
    expect(person(J)).toMatchObject({ drinks: 3, uniques: 2, firstFinds: 2, exclusives: 1 });
    expect(person(S)).toMatchObject({ drinks: 2, uniques: 2, firstFinds: 1, exclusives: 1 });
    // the no-photo log is a drink but not a unique; the deleted one is nothing
    expect(person(A)).toMatchObject({ drinks: 1, uniques: 0, firstFinds: 0 });
  });
  it('ranks the leaderboard by finds, then uniques, then pints’ worth', () => {
    expect(st.people.map((p) => p.profile.display_name)).toEqual(['Jamie', 'Sam', 'Alex']);
  });
  it('makes finds add up to the group total', () => {
    expect(st.people.reduce((n, p) => n + p.firstFinds, 0)).toBe(st.groupUniques);
  });
});

describe('merged beers', () => {
  it('count once, under the beer they were merged into', () => {
    const dupe = beer('b-dupe', 'Punk I.P.A', 'Brewdog', { merged_into: punk.id });
    const st = computeStats(
      input([log(J, punk.id, '2027-01-02T20:00:00Z'), log(S, dupe.id, '2027-01-03T20:00:00Z')], {
        beers: byId([punk, dupe]),
      }),
    );
    expect(st.groupUniques).toBe(1);
    expect(st.enriched[1].beer.id).toBe(punk.id);
    expect(st.people.find((p) => p.profile.id === S)).toMatchObject({ uniques: 1, firstFinds: 0 });
  });
});

describe('beer days', () => {
  it('puts a pint after midnight on the night before', () => {
    // Friday 8 Jan 2027, 00:30 in London (UTC in winter)
    const st = computeStats(input([log(J, punk.id, '2027-01-08T00:30:00Z'), log(J, table.id, '2027-01-08T04:00:00Z')]));
    expect(st.enriched[0].dayKey).toBe('2027-01-07');
    expect(st.enriched[0].dow).toBe(3); // Thursday night
    expect(st.enriched[0].hour).toBe(0);
    expect(st.enriched[1].dayKey).toBe('2027-01-08');
  });
});

describe('practice run', () => {
  const logs = [log(J, punk.id, '2026-12-10T20:00:00Z'), log(S, table.id, '2027-01-02T20:00:00Z')];
  it('keeps practice beers out of the challenge count', () => {
    expect(computeStats(input(logs)).groupUniques).toBe(1);
    const practice = computeStats(input(logs, { season: 'practice', now: new Date('2026-12-12T12:00:00Z') }));
    expect(practice.groupUniques).toBe(1);
    expect(practice.firstFind.has(punk.id)).toBe(true);
    expect(practice.pace).toBeNull();
  });
});

describe('pace', () => {
  it('compares the count with an even pace to the target', () => {
    const many = Array.from({ length: 30 }, (_, i) => beer(`b-${i}`, `Beer ${i}`, 'Brewery'));
    const logs = many.map((b, i) => log(J, b.id, `2027-01-0${1 + (i % 9)}T20:00:00Z`));
    const st = computeStats(input(logs, { beers: byId(many), now: new Date('2027-01-11T00:00:00Z') }));
    const p = st.pace!;
    expect(p.totalDays).toBe(365);
    expect(p.elapsedDays).toBeCloseTo(10, 5);
    expect(p.expectedNow).toBeCloseTo((1000 * 10) / 365, 5);
    expect(p.ahead).toBeCloseTo(30 - (1000 * 10) / 365, 5);
    expect(p.neededPerDay).toBeCloseTo(970 / 355, 5);
    expect(p.projected).toBe(Math.round(3 * 365));
  });
  it('draws the running total day by day, counting the first night’s small hours on day one', () => {
    const logs = [
      log(J, punk.id, '2027-01-01T00:30:00Z'), // New Year's Eve's beer day, but in the challenge
      log(S, table.id, '2027-01-02T20:00:00Z'),
      log(A, stout.id, '2027-01-04T20:00:00Z'),
    ];
    const st = computeStats(input(logs, { now: new Date('2027-01-05T12:00:00Z') }));
    expect(st.cumulative.map((c) => c.value)).toEqual([1, 2, 2, 3, 3]);
    expect(st.cumulative[0].day).toBe('2027-01-01');
    expect(st.dayLabels).toHaveLength(365);
  });
});

describe('ratings', () => {
  it('scores a beer as the average of each person’s average', () => {
    const logs = [
      log(J, punk.id, '2027-01-02T20:00:00Z', { rating: 10 }),
      log(J, punk.id, '2027-01-03T20:00:00Z', { rating: 10 }),
      log(J, punk.id, '2027-01-04T20:00:00Z', { rating: 10 }),
      log(S, punk.id, '2027-01-04T20:00:00Z', { rating: 4 }),
    ];
    const score = computeStats(input(logs)).beerScores[0];
    expect(score.score).toBe(7); // not 8.5: one keen drinker can't skew it
    expect(score.raters).toBe(2);
    expect(score.spread).toBe(6);
  });
});

describe('streaks', () => {
  const logs = ['01', '02', '03', '05'].map((d, i) => log(J, [punk, table, stout, af][i].id, `2027-01-${d}T20:00:00Z`));
  it('counts days in a row with a new beer', () => {
    const jamie = (now: string) => computeStats(input(logs, { now: new Date(now) })).people.find((p) => p.profile.id === J)!;
    expect(jamie('2027-01-06T12:00:00Z')).toMatchObject({ bestStreak: 3, currentStreak: 1 });
    expect(jamie('2027-01-08T12:00:00Z')).toMatchObject({ bestStreak: 3, currentStreak: 0 });
  });
});

describe('breakdowns', () => {
  it('groups spellings of one brewery together', () => {
    const k2 = beer('b-k2', 'Pale Ale Citra', 'Kernel Brewery');
    const st = computeStats(input([log(J, table.id, '2027-01-02T20:00:00Z'), log(J, k2.id, '2027-01-03T20:00:00Z')], { beers: byId([table, k2]) }));
    expect(st.breweries).toHaveLength(1);
    expect(st.breweries[0]).toMatchObject({ uniques: 2, drinks: 2 });
  });
  it('bins strength by ABV band', () => {
    const abvs = [0, 0.5, 3.4, 3.5, 4.4, 5, 8.9, 9, 12];
    const bs = abvs.map((abv, i) => beer(`b-${i}`, `Beer ${i}`, 'Brewery', { abv }));
    const st = computeStats(input(bs.map((b) => log(J, b.id, '2027-01-02T20:00:00Z')), { beers: byId(bs) }));
    expect(Object.fromEntries(st.abvBins.map((b) => [b.short, b.count]))).toEqual({
      AF: 2, '<3.5': 1, '3.5': 1, '4': 1, '4.5': 0, '5': 1, '6': 0, '7': 1, '9+': 2,
    });
  });
  it('counts drinks and new beers per place', () => {
    const crown = venue('v-crown', 'The Crown');
    const logs = [
      log(J, punk.id, '2027-01-02T20:00:00Z', { venue_id: crown.id }),
      log(S, punk.id, '2027-01-02T20:30:00Z', { venue_id: crown.id }),
      log(S, table.id, '2027-01-09T20:30:00Z', { venue_id: crown.id }),
    ];
    const st = computeStats(input(logs, { venues: byId([crown]) }));
    expect(st.venues[0]).toMatchObject({ drinks: 3, pints: 3, uniques: 2, days: 2 });
  });
});

describe('previewLog (the banner while logging)', () => {
  const logs = [log(J, punk.id, '2027-01-02T20:00:00Z')];
  const st = computeStats(input(logs));
  const preview = (beerId: string | null, userId: string, reason: Parameters<typeof previewLog>[0]['reason'] = null) =>
    previewLog({ stats: st, beerId, userId, reason, season: 'challenge' });

  it('celebrates a beer new to the group, with its number', () => {
    expect(preview(table.id, S)).toMatchObject({ kind: 'group', number: 2 });
    expect(preview(null, S)).toMatchObject({ kind: 'group', number: 2 }); // a brand-new beer
  });
  it('says when it is only new for you', () => {
    expect(preview(punk.id, S)).toMatchObject({ kind: 'personal' });
  });
  it('calls a beer you have had a repeat', () => {
    expect(preview(punk.id, J)).toMatchObject({ kind: 'repeat', text: 'A repeat: adds to your pints’ worth' });
    expect(preview(punk.id, J, 'no_photo')).toMatchObject({ kind: 'repeat' });
  });
  it('warns when a log that would count breaks a rule', () => {
    expect(preview(table.id, S, 'no_photo')).toMatchObject({ kind: 'ineligible', text: 'Won’t count: no photo' });
    expect(preview(punk.id, S, 'too_small')).toMatchObject({ kind: 'ineligible' });
  });
  it('labels practice finds as practice', () => {
    expect(previewLog({ stats: st, beerId: table.id, userId: S, reason: null, season: 'practice' })).toMatchObject({ kind: 'practice' });
  });
});

describe('pints’ worth', () => {
  const crown = venue('v-crown', 'The Crown');
  const fox = venue('v-fox', 'The Fox');
  // Friday 8 Jan: Jamie has four thirds of Table Beer at the Crown, then a pint of stout (5 drinks, 2.3 pints).
  // Saturday 9 Jan: Sam has three pints of Punk at the Fox (3 drinks, 3 pints).
  const logs = [
    log(S, stout.id, '2027-01-04T19:00:00Z', { volume_ml: 284, venue_id: crown.id }), // Monday, a half
    log(J, table.id, '2027-01-08T19:00:00Z', { volume_ml: 189, venue_id: crown.id }),
    log(J, table.id, '2027-01-08T19:45:00Z', { volume_ml: 189, venue_id: crown.id }),
    log(J, table.id, '2027-01-08T20:30:00Z', { volume_ml: 189, venue_id: crown.id }),
    log(J, table.id, '2027-01-08T21:15:00Z', { volume_ml: 189, venue_id: crown.id }),
    log(J, stout.id, '2027-01-08T23:30:00Z'),
    log(S, punk.id, '2027-01-09T20:00:00Z', { venue_id: fox.id }),
    log(S, punk.id, '2027-01-09T21:00:00Z', { venue_id: fox.id }),
    log(S, punk.id, '2027-01-09T22:00:00Z', { venue_id: fox.id }),
    log(J, cider.id, '2027-01-10T18:00:00Z', { volume_ml: 284 }), // Sunday, a half
  ];
  const st = computeStats(input(logs, { venues: byId([crown, fox]) }));
  const person = (id: string) => st.people.find((p) => p.profile.id === id)!;
  const fact = (label: string) => st.facts.find((f) => f.label === label);

  it('adds up what each person drank, a third as a third', () => {
    expect(person(J).drinks).toBe(6);
    expect(person(J).pints).toBeCloseTo(1608 / 568, 9);
    expect(person(S)).toMatchObject({ drinks: 4, pints: 3.5 });
  });
  it('breaks a leaderboard tie on pints’ worth, not on the number of drinks', () => {
    // one find and one beer each: Jamie had three thirds, Sam one pint
    const tie = computeStats(
      input([
        log(J, punk.id, '2027-01-02T20:00:00Z', { volume_ml: 189 }),
        log(J, punk.id, '2027-01-02T21:00:00Z', { volume_ml: 189 }),
        log(J, punk.id, '2027-01-02T22:00:00Z', { volume_ml: 189 }),
        log(S, table.id, '2027-01-02T20:00:00Z'),
      ]),
    );
    expect(tie.people.slice(0, 2).map((p) => p.profile.display_name)).toEqual(['Sam', 'Jamie']);
  });
  it('charts pints by beer day, hour and day of the year', () => {
    expect(st.dow[4][J]).toBeCloseTo(1324 / 568, 9); // Friday night, the pint at 23:30 included
    expect(st.dow[5][S]).toBe(3);
    expect(st.dow[0][S]).toBe(0.5);
    expect(st.hours[20][S]).toBe(1);
    expect(st.hours[19][J]).toBeCloseTo((2 * 189) / 568, 9); // 19:00 and 19:45
    expect(st.dowHour[5][20]).toBe(1);
    expect(st.calendar.get('2027-01-09')).toBe(3);
    expect(st.calendar.get('2027-01-10')).toBe(0.5);
  });
  it('ranks places by pints’ worth', () => {
    expect(st.venues.map((v) => [v.venue.name, v.drinks])).toEqual([
      ['The Fox', 3],
      ['The Crown', 5],
    ]);
    expect(st.venues[1].pints).toBeCloseTo(1040 / 568, 9);
  });
  it('adds pints to breweries, ranked by different beers first', () => {
    expect(st.breweries.map((b) => b.brewery)).toEqual(['The Kernel', 'BrewDog', 'Westons']);
    expect(st.breweries[0]).toMatchObject({ uniques: 2, drinks: 6 });
    expect(st.breweries[0].pints).toBeCloseTo(1608 / 568, 9);
    expect(st.breweries[1]).toMatchObject({ drinks: 3, pints: 3 });
  });
  it('measures the fun facts in pints', () => {
    expect(fact('Biggest session')).toEqual({ label: 'Biggest session', value: '3 pints', detail: 'Sam, Sat 9 Jan' });
    expect(fact('Most drunk beer')).toMatchObject({ value: 'Punk IPA', detail: '3 pints' }); // not the four thirds
    expect(fact('Second home')).toMatchObject({ value: 'The Fox', detail: '3 pints' });
    expect(fact('Fri–Sun share')).toMatchObject({ value: '92%', detail: 'of all pints' }); // 9 of 10 drinks, but 92% of the beer
  });
  it('leaves out a biggest session of a pint or less', () => {
    const halves = computeStats(input([log(J, punk.id, '2027-01-02T20:00:00Z', { volume_ml: 284 }), log(J, table.id, '2027-01-02T21:00:00Z', { volume_ml: 284 })]));
    expect(halves.facts.find((f) => f.label === 'Biggest session')).toBeUndefined();
  });
  it('writes pints to one decimal place below 100, without a trailing .0', () => {
    expect(pints(0)).toBe('0');
    expect(pints(189 / 568)).toBe('0.3');
    expect(pints(1)).toBe('1');
    expect(pints(1323 / 568)).toBe('2.3');
    expect(pints(99.94)).toBe('99.9');
    expect(pints(99.96)).toBe('100');
    expect(pints(1234.4)).toBe('1,234');
    expect(pintsText(1)).toBe('1 pint');
    expect(pintsText(0.5)).toBe('0.5 pints');
    expect(pintsText(1608 / 568)).toBe('2.8 pints');
  });
});
