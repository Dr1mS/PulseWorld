const usa = require('./usa');
const france = require('./france');
const china = require('./china');
const russia = require('./russia');
const europe = require('./europe');
const asia = require('./asia');
const middleEast = require('./middle-east');
const latam = require('./latam');
const africa = require('./africa');
const tech = require('./tech');
const finance = require('./finance');
const organizations = require('./organizations');

const ALL_ENTITIES = [
  ...usa,
  ...france,
  ...china,
  ...russia,
  ...europe,
  ...asia,
  ...middleEast,
  ...latam,
  ...africa,
  ...tech,
  ...finance,
  ...organizations
];

// Build lookup maps for fast access
const byId = new Map();
const byCategory = new Map();
const byRegion = new Map();
const byInfluence = new Map();
const byCountry = new Map();

ALL_ENTITIES.forEach(entity => {
  byId.set(entity.id, entity);

  if (!byCategory.has(entity.category)) byCategory.set(entity.category, []);
  byCategory.get(entity.category).push(entity);

  if (!byRegion.has(entity.region)) byRegion.set(entity.region, []);
  byRegion.get(entity.region).push(entity);

  if (!byInfluence.has(entity.influence)) byInfluence.set(entity.influence, []);
  byInfluence.get(entity.influence).push(entity);

  if (!byCountry.has(entity.country)) byCountry.set(entity.country, []);
  byCountry.get(entity.country).push(entity);
});

module.exports = {
  getAllEntities() {
    return ALL_ENTITIES;
  },

  getEntityById(id) {
    return byId.get(id) || null;
  },

  getEntitiesByCategory(category) {
    return byCategory.get(category) || [];
  },

  getEntitiesByRegion(region) {
    return byRegion.get(region) || [];
  },

  getEntitiesByInfluence(influence) {
    return byInfluence.get(influence) || [];
  },

  getEntitiesByCountry(country) {
    return byCountry.get(country) || [];
  },

  getCategories() {
    return [...byCategory.keys()];
  },

  getRegions() {
    return [...byRegion.keys()];
  },

  getEntityCount() {
    return ALL_ENTITIES.length;
  },

  // Search entities by text (name, title, description)
  searchEntities(query) {
    const q = query.toLowerCase();
    return ALL_ENTITIES.filter(e =>
      e.name.toLowerCase().includes(q) ||
      e.title.toLowerCase().includes(q) ||
      e.id.includes(q)
    );
  }
};
