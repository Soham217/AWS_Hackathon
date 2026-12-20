import type { Portfolio } from './portfolioSchema';

/**
 * Deterministic fallback used when no model is reachable (Bedrock blocked, no hosted key, worker-only
 * local provider). It only restates what the Parent wrote: colours and garments are paired by
 * proximity, nothing is invented. The Parent reviews and corrects the result on the next screen.
 */

type Hit = { index: number; end: number; value: string };

const COLORS: [RegExp, string][] = [
  [/\b(red|maroon)\b|लाल|लाल रंग/i, 'red'],
  [/\b(blue|navy|denim)\b|नील[ाीे]|नीला/i, 'blue'],
  [/\b(green|olive)\b|हर[ाीे]|हरा/i, 'green'],
  [/\b(yellow)\b|पीला|पीली|पीले/i, 'yellow'],
  [/\b(black)\b|काला|काली|काले/i, 'black'],
  [/\b(white)\b|सफ़ेद|सफेद|सफ़ेद/i, 'white'],
  [/\b(orange)\b|नारंगी|संतरी/i, 'orange'],
  [/\b(pink)\b|गुलाबी/i, 'pink'],
  [/\b(purple|violet)\b|बैंगनी|जामुनी/i, 'purple'],
  [/\b(brown|tan)\b|भूरा|भूरी/i, 'brown'],
  [/\b(grey|gray)\b|धूसर|ग्रे/i, 'grey'],
];

const GARMENTS: [RegExp, string][] = [
  [/\b(puffer jacket|jacket|coat)\b|जैकेट|कोट/i, 'jacket'],
  [/\b(t-?shirt|tee)\b|टी-शर्ट/i, 't-shirt'],
  [/(?<!-)\b(shirt)\b|शर्ट/i, 'shirt'],
  [/\b(hoodie|hoody)\b|हुडी/i, 'hoodie'],
  [/\b(jeans|denim)\b|जींस/i, 'jeans'],
  [/\b(trousers?|pants?)\b|पैंट|पतलून/i, 'trousers'],
  [/\b(shorts)\b|शॉर्ट्स/i, 'shorts'],
  [/\b(dress)\b|ड्रेस/i, 'dress'],
  [/\b(skirt)\b|स्कर्ट/i, 'skirt'],
  [/\b(sweater|jumper|sweatshirt)\b|स्वेटर/i, 'sweater'],
  [/\b(shoes?|sneakers?|boots?|sandals?|chappals?)\b|जूते|चप्पल/i, 'shoes'],
  [/\b(cap|hat)\b|टोपी/i, 'cap'],
  [/\b(glasses|spectacles)\b|चश्मा/i, 'glasses'],
];

function findHits(text: string, entries: [RegExp, string][]): Hit[] {
  const hits: Hit[] = [];
  for (const [re, value] of entries) {
    const global = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
    let m: RegExpExecArray | null;
    while ((m = global.exec(text))) {
      hits.push({ index: m.index, end: m.index + m[0].length, value });
      if (m[0].length === 0) global.lastIndex += 1;
    }
  }
  return hits.sort((a, b) => a.index - b.index);
}

/** The nearest colour on either side of a hit, within 28 characters. */
function nearestColour(hit: Hit, colours: Hit[]): string | null {
  let best: { distance: number; colour: string } | null = null;
  for (const colour of colours) {
    const distance = colour.index < hit.index ? hit.index - colour.end : colour.index - hit.end;
    if (distance < 0 || distance > 28) continue;
    if (!best || distance < best.distance) best = { distance, colour: colour.value };
  }
  return best?.colour ?? null;
}

export function ruleBasedPortfolio(text: string, languageHint?: 'en' | 'hi'): Portfolio {
  const lower = text.toLowerCase();
  const language: 'en' | 'hi' = /[\u0900-\u097F]/.test(text) ? 'hi' : (languageHint ?? 'en');
  const colours = findHits(lower, COLORS);
  const garments = findHits(lower, GARMENTS);

  const clothing: { item: string; colour: string | null }[] = [];
  // One-to-one pairing: the closest garment/colour pair wins first, so "red jacket, blue jeans"
  // never becomes two jackets. Unpaired garments keep a null colour.
  const pairs: { garment: number; colour: number; distance: number }[] = [];
  garments.forEach((garment, gi) => {
    colours.forEach((colour, ci) => {
      const distance = colour.index < garment.index ? garment.index - colour.end : colour.index - garment.end;
      if (distance >= 0 && distance <= 28) pairs.push({ garment: gi, colour: ci, distance });
    });
  });
  pairs.sort((a, b) => a.distance - b.distance);
  const garmentColour = new Map<number, string>();
  const usedColours = new Set<number>();
  for (const pair of pairs) {
    if (garmentColour.has(pair.garment) || usedColours.has(pair.colour)) continue;
    garmentColour.set(pair.garment, colours[pair.colour].value);
    usedColours.add(pair.colour);
  }
  garments.forEach((garment, gi) => {
    const colour = garmentColour.get(gi) ?? null;
    if (!clothing.some((c) => c.item === garment.value && c.colour === colour)) clothing.push({ item: garment.value, colour });
  });

  const backpackHit = findHits(lower, [[/\b(backpack|bag)\b|बैग|बस्ता/i, 'backpack']])[0];
  const backpackColour = backpackHit ? nearestColour(backpackHit, colours) : null;

  const hairHit = findHits(lower, [[/\b(hair)\b|बाल/i, 'hair']])[0];
  const hairColour = hairHit ? nearestColour(hairHit, colours) : null;

  const ageMatch = /(\d{1,2})\s*(?:years?|yrs?|साल|वर्ष)/i.exec(text);
  const feetMatch = /(\d(?:\.\d)?)\s*(?:feet|foot|ft|फीट|फुट)/i.exec(text);
  const inchesMatch = /(\d{1,2})\s*(?:inches?|इंच)/i.exec(text);
  const heightCue = feetMatch
    ? `about ${feetMatch[1]} feet${inchesMatch ? ` ${inchesMatch[1]} inches` : ''}`
    : /\bwaist\b|कमर/i.test(lower)
      ? 'comes up to an adult’s waist'
      : null;

  const otherDetails: string[] = [];
  const held = /(?:carrying|holding)\s+([^.,;\n]+)/i.exec(text);
  if (held) otherDetails.push(held[1].trim().slice(0, 80));
  if (/\b(toy|teddy|doll)\b|खिलौना/i.test(lower) && !otherDetails.some((d) => /toy|teddy|doll|खिलौना/i.test(d))) otherDetails.push('toy');
  if (/\bglasses\b|चश्मा/i.test(lower) && !clothing.some((c) => c.item === 'glasses')) otherDetails.push('glasses');

  const jacket = clothing.find((c) => c.item === 'jacket');

  return {
    language,
    clothing,
    jacketColour: jacket?.colour ?? null,
    backpack: { present: backpackHit ? true : null, colour: backpackColour },
    heightCue,
    approximateAge: ageMatch ? `${ageMatch[1]} years` : null,
    hair: hairColour ? `${hairColour} hair` : hairHit ? 'hair described' : null,
    otherDetails,
    originalText: text,
  };
}
