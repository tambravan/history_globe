// Manual corrections to Cliopatria borders, used only for population totals and for which state a
// city belongs to (the map still draws Cliopatria's borders). Every entry is listed in docs/DATA.md.
//
// Cliopatria draws territory under military occupation as part of the occupying state, and in
// several cases keeps it there long after the occupation ended. The occupied people weren't part of
// the occupier's population, so these masks remove that land from the occupier's shapes whose years
// overlap [from, to]. The mask is the occupied country's own Cliopatria shape in `year`, or a box.

export type Occupation = {
  /** State whose shapes are corrected (Cliopatria name, without composite parentheses). */
  state: string;
  from: number;
  to: number;
  mask: { name: string; year: number } | { box: [number, number, number, number] };
  note: string;
};

const WEST_GERMANY = { name: 'Federal Republic of Germany', year: 1960 };

export const OCCUPATIONS: Occupation[] = [
  { state: 'United States of America', from: 1941, to: 1945, mask: { box: [-75, 59, -10, 84] },
    note: 'Greenland and Iceland: wartime US bases, not US territory.' },
  { state: 'United States of America', from: 1945, to: 1966, mask: WEST_GERMANY,
    note: 'US occupation zone of Germany (1945–49); Cliopatria extends it to 1966.' },
  { state: 'British Empire', from: 1945, to: 1946, mask: WEST_GERMANY, note: 'British occupation zone of Germany.' },
  { state: 'French Fourth Republic', from: 1945, to: 1949, mask: WEST_GERMANY, note: 'French occupation zone of Germany.' },
  { state: 'Union of Soviet Socialist Republics', from: 1945, to: 1948, mask: { name: 'German Democratic Republic', year: 1960 },
    note: 'Soviet occupation zone of Germany.' },
  { state: 'Union of Soviet Socialist Republics', from: 1945, to: 1946, mask: { name: 'Second Republic of Austria', year: 1960 },
    note: 'Soviet occupation zone of Austria.' },
  { state: 'United States of America', from: 1945, to: 1945, mask: { name: 'Second Republic of Austria', year: 1960 },
    note: 'US occupation zone of Austria.' },
  { state: 'United States of America', from: 1946, to: 1966, mask: { name: 'Republic of Korea', year: 1960 },
    note: 'US occupation of southern Korea (1945–48); Cliopatria extends it to 1966.' },
  { state: 'Union of Soviet Socialist Republics', from: 1946, to: 1947, mask: { name: "Democratic People's Republic of Korea", year: 1960 },
    note: 'Soviet occupation of northern Korea (1945–48).' },
  { state: 'United States of America', from: 1945, to: 2005, mask: { name: 'Japan', year: 1980 },
    note: 'Allied occupation of Japan (1945–52) and US administration of Okinawa (to 1972); Cliopatria extends both.' },
  { state: 'United States of America', from: 1967, to: 2005, mask: { name: 'Socialist Republic of Vietnam', year: 1990 },
    note: 'South Vietnam was an independent US ally, not US territory; Cliopatria keeps it in the US shape to 2005.' },
  { state: 'United States of America', from: 2006, to: 2013, mask: { name: 'Republic of Iraq', year: 2020 },
    note: 'US-led occupation of Iraq (2003–11).' },
];

/**
 * Display names for cities whose source name is misspelled, outdated, or where the bracketed part of a
 * UN name isn't the English name. Keys are the name as it appears in Reba et al. or in WUP 2018.
 * A historical city joined to a UN agglomeration keeps its (English) Reba name unless the UN name is listed
 * here; UN-only cities use the English name in brackets.
 */
export const CITY_NAMES: Record<string, string> = {
  // Reba et al.: spelling errors.
  'Sao Paolo': 'São Paulo', Beruit: 'Beirut', Ougadougou: 'Ouagadougou', Japalpur: 'Jabalpur', Yadz: 'Yazd',
  Vladikavkatz: 'Vladikavkaz', Taxilla: 'Taxila', Duhuang: 'Dunhuang', Brussel: 'Brussels', Nurnberg: 'Nuremberg',
  // Reba et al.: names officially changed since (the app uses one name per city).
  Calcutta: 'Kolkata', Madras: 'Chennai', Bombay: 'Mumbai', Cochin: 'Kochi', Calicut: 'Kozhikode', Kiev: 'Kyiv',
  Quilon: 'Kollam', Palghat: 'Palakkad', Pondicherry: 'Puducherry', Cossimbazar: 'Baharampur', 'Deri Ghazi Khan': 'Dera Ghazi Khan',
  Kharkov: 'Kharkiv', Lvov: 'Lviv', Odessa: 'Odesa', Dnipropetrovsk: 'Dnipro', Konigsberg: 'Kaliningrad', Brunn: 'Brno',
  Tammerfors: 'Tampere', Smyrna: 'Izmir', Edessa: 'Şanlıurfa', Urmieh: 'Urmia', Mengo: 'Kampala', Ilade: 'Ikorodu', Ikoso: 'Saki',
  // Reba et al.: older romanisations of Chinese names.
  Nanhai: 'Foshan', Swatow: 'Shantou', Tsinkiang: 'Quanzhou', Chinkiang: 'Zhenjiang', Pochow: 'Bozhou', Meihsien: 'Meizhou',
  // WUP 2018: the bracket holds a former, municipal or regional name, not the English one.
  'Thoothukkudi (Tuticorin)': 'Thoothukkudi', 'Makassar (Ujung Pandang)': 'Makassar', 'Guwahati (Gauhati)': 'Guwahati',
  'Port Elizabeth (Nelson Mandela Bay)': 'Port Elizabeth', 'East London (Buffalo City)': 'East London',
  'Port Sudan (Bur Sudan)': 'Port Sudan', 'Muenster (Westfalen)': 'Münster',
  'Southampton/Portsmouth (South Hampshire)': 'Southampton–Portsmouth',
  // WUP 2018: regional agglomerations joined to one of their historical towns.
  'West Yorkshire': 'Leeds–Bradford', 'Baixada Santista': 'Santos', 'Grande São Luís': 'São Luís',
};
