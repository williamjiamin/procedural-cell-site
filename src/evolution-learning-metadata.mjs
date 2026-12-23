const SITE = 'https://williamjiamin.github.io/procedural-cell-site/';
const PAGE = new URL('evolution.html', SITE).href;

export function buildEvolutionLearningMetadata() {
  return {
    '@context': 'https://schema.org',
    '@type': ['WebPage', 'LearningResource'],
    name: 'Cell Evolution and Gradient Playground | Simple Biology: Cell Lab',
    url: PAGE,
    inLanguage: 'en',
    isPartOf: { '@type': 'WebSite', name: 'Simple Biology: Cell Lab', url: SITE },
    hasPart: {
      '@type': 'WebPageElement',
      name: 'Gradient playground',
      url: PAGE + '#gradient-playground',
    },
    isAccessibleForFree: true,
    learningResourceType: 'Interactive model',
    educationalUse: 'STEM exploration',
    teaches: 'Read a time series and compare a virtual gradient with a fading signal in a dimensionless marker playground.',
    description: 'Explore an offline teaching illustration and a separate local gradient playground with marker paths and bounded signal history. The playground does not model living organisms.',
  };
}

// Output goes inside a raw-text HTML script element. Escape the markup opener
// without changing the JSON value; always keep LF and a static no-JS copy.
export function renderEvolutionLearningMetadata() {
  return JSON.stringify(buildEvolutionLearningMetadata(), null, 2).replaceAll('<', '\\u003c');
}

export const VOCABULARY = Object.freeze([
  ['Trait', 'An observable characteristic. In the field guide, a trait is a drawn feature such as a ring or a band.'],
  ['Variation', 'A difference in characteristics among individuals. Compare the three illustrated specimens to find examples.'],
  ['Generation', 'A position in a sequence of parents and offspring. A model tick measures an update, not a generation.'],
  ['Species', 'A grouping biologists use to classify organisms. The three named groups here are fictional; appearance alone does not establish a biological species.'],
].map(row => Object.freeze(row)));

export function buildNotebookGlossary() {
  return {'@context':'https://schema.org', '@type':'DefinedTermSet', '@id': PAGE + '#field-glossary',
    name:'Reading the specimen field guide', inLanguage:'en',
    hasDefinedTerm: VOCABULARY.map(([name,description]) => ({'@type':'DefinedTerm', name, description,
      '@id':PAGE + '#term-' + name.toLowerCase()}))};
}
