import { drinkOfDay, inSeason, nextFestival, produceNow, regionOf } from '../src/lib/seasonal';

/** What the app's seasonal rules give for these cases, for services/seasonal/tests to compare with the Python ones. */
const lines = JSON.parse(process.argv[2]) as string[];
const out = [];
for (const date of ['2026-12-18', '2027-01-10', '2027-04-02', '2027-07-15', '2027-10-20'])
  for (const home of ['Punjabi', 'South Indian', 'Bengali', 'Gujarati', null]) {
    const region = regionOf(home);
    out.push({
      date,
      home,
      produce: produceNow(date, region).map((p) => p.name),
      festival: nextFestival(date, region)?.name ?? null,
      uses: inSeason({ ingredients: lines.map((raw) => ({ raw })) } as never, date, region),
      drink: drinkOfDay(date).name,
    });
  }
console.log(JSON.stringify(out));
