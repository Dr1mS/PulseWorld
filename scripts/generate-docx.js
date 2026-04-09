/**
 * Pulse World — DOCX Presentation Generator
 * Generates a professional bilingual (FR/EN) portfolio document
 * Run: node scripts/generate-docx.js
 */

const {
  Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell,
  HeadingLevel, AlignmentType, BorderStyle, WidthType, PageBreak,
  Header, Footer, PageNumber, NumberFormat, ShadingType, TabStopType, TabStopPosition
} = require('docx');
const fs = require('fs');
const path = require('path');

// ─── Colors ──────────────────────────────────────────────────────
const BLUE = '1a56db';
const DARK = '1e293b';
const GRAY = '64748b';
const LIGHT_BLUE = 'dbeafe';
const LIGHT_GRAY = 'f1f5f9';
const WHITE = 'ffffff';
const GREEN = '16a34a';
const RED = 'ef4444';
const ORANGE = 'f59e0b';
const PURPLE = '7c3aed';
const TEAL = '0d9488';

// ─── Helpers ─────────────────────────────────────────────────────
function heading1(text) {
  return new Paragraph({
    children: [new TextRun({ text, bold: true, size: 32, color: BLUE, font: 'Calibri' })],
    heading: HeadingLevel.HEADING_1,
    spacing: { before: 400, after: 200 },
    border: { bottom: { style: BorderStyle.SINGLE, size: 2, color: BLUE } },
  });
}

function heading2(text) {
  return new Paragraph({
    children: [new TextRun({ text, bold: true, size: 26, color: DARK, font: 'Calibri' })],
    heading: HeadingLevel.HEADING_2,
    spacing: { before: 300, after: 150 },
  });
}

function heading3(text) {
  return new Paragraph({
    children: [new TextRun({ text, bold: true, size: 22, color: GRAY, font: 'Calibri' })],
    heading: HeadingLevel.HEADING_3,
    spacing: { before: 200, after: 100 },
  });
}

function para(text, opts = {}) {
  return new Paragraph({
    children: [new TextRun({ text, size: 21, color: opts.color || DARK, font: 'Calibri', bold: opts.bold, italics: opts.italics })],
    spacing: { after: opts.spacingAfter || 120 },
    alignment: opts.alignment || AlignmentType.LEFT,
  });
}

function richPara(runs, opts = {}) {
  return new Paragraph({
    children: runs.map(r => new TextRun({ size: 21, color: DARK, font: 'Calibri', ...r })),
    spacing: { after: opts.spacingAfter || 120 },
    alignment: opts.alignment || AlignmentType.LEFT,
    bullet: opts.bullet ? { level: opts.bulletLevel || 0 } : undefined,
  });
}

function bullet(text, level = 0) {
  return new Paragraph({
    children: [new TextRun({ text, size: 21, color: DARK, font: 'Calibri' })],
    bullet: { level },
    spacing: { after: 60 },
  });
}

function richBullet(runs, level = 0) {
  return new Paragraph({
    children: runs.map(r => new TextRun({ size: 21, color: DARK, font: 'Calibri', ...r })),
    bullet: { level },
    spacing: { after: 60 },
  });
}

function emptyLine() {
  return new Paragraph({ children: [], spacing: { after: 100 } });
}

function pageBreak() {
  return new Paragraph({ children: [new PageBreak()] });
}

function tableCell(text, opts = {}) {
  return new TableCell({
    children: [new Paragraph({
      children: [new TextRun({
        text,
        size: opts.headerSize || 19,
        color: opts.color || DARK,
        font: 'Calibri',
        bold: opts.bold || false,
      })],
      alignment: opts.alignment || AlignmentType.LEFT,
    })],
    shading: opts.shading ? { type: ShadingType.SOLID, color: opts.shading } : undefined,
    width: opts.width ? { size: opts.width, type: WidthType.PERCENTAGE } : undefined,
    verticalAlign: 'center',
  });
}

function createTable(headers, rows, colWidths) {
  const headerRow = new TableRow({
    children: headers.map((h, i) => tableCell(h, {
      bold: true, color: WHITE, shading: BLUE,
      headerSize: 20,
      width: colWidths ? colWidths[i] : undefined,
    })),
    tableHeader: true,
  });

  const dataRows = rows.map((row, ri) => new TableRow({
    children: row.map((cell, ci) => tableCell(cell, {
      shading: ri % 2 === 0 ? LIGHT_GRAY : WHITE,
      width: colWidths ? colWidths[ci] : undefined,
    })),
  }));

  return new Table({
    rows: [headerRow, ...dataRows],
    width: { size: 100, type: WidthType.PERCENTAGE },
  });
}

// ─── Cover Page ──────────────────────────────────────────────────
function buildCoverPage() {
  return [
    emptyLine(), emptyLine(), emptyLine(), emptyLine(), emptyLine(),
    emptyLine(), emptyLine(), emptyLine(),
    new Paragraph({
      children: [new TextRun({ text: 'PULSE', size: 72, bold: true, color: DARK, font: 'Calibri' }),
                 new TextRun({ text: ' WORLD', size: 72, bold: true, color: BLUE, font: 'Calibri' })],
      alignment: AlignmentType.CENTER,
      spacing: { after: 200 },
    }),
    new Paragraph({
      children: [new TextRun({
        text: 'Plateforme de Monitoring G\u00e9opolitique & Financier en Temps R\u00e9el',
        size: 28, color: GRAY, font: 'Calibri'
      })],
      alignment: AlignmentType.CENTER,
      spacing: { after: 400 },
    }),
    new Paragraph({
      children: [new TextRun({
        text: '\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500',
        size: 20, color: BLUE, font: 'Calibri'
      })],
      alignment: AlignmentType.CENTER,
      spacing: { after: 400 },
    }),
    new Paragraph({
      children: [new TextRun({
        text: 'Intelligence artificielle locale  \u00b7  15+ sources de donn\u00e9es  \u00b7  Pr\u00e9dictions autonomes',
        size: 22, color: DARK, font: 'Calibri', italics: true
      })],
      alignment: AlignmentType.CENTER,
      spacing: { after: 200 },
    }),
    new Paragraph({
      children: [new TextRun({
        text: '100% local  \u00b7  Zero cloud  \u00b7  Real-time  \u00b7  Self-improving',
        size: 20, color: GRAY, font: 'Calibri'
      })],
      alignment: AlignmentType.CENTER,
      spacing: { after: 800 },
    }),
    emptyLine(), emptyLine(), emptyLine(), emptyLine(),
    new Paragraph({
      children: [new TextRun({
        text: 'Document technique \u2014 Portfolio',
        size: 22, color: GRAY, font: 'Calibri'
      })],
      alignment: AlignmentType.CENTER,
      spacing: { after: 100 },
    }),
    new Paragraph({
      children: [new TextRun({
        text: 'F\u00e9vrier 2026',
        size: 22, color: GRAY, font: 'Calibri'
      })],
      alignment: AlignmentType.CENTER,
    }),
    pageBreak(),
  ];
}

// ─── Section 1: Introduction ─────────────────────────────────────
function buildSection1() {
  return [
    heading1('1. Introduction & Vision'),
    para('Pulse World est une plateforme de surveillance mondiale en temps r\u00e9el qui agr\u00e8ge, analyse et pr\u00e9dit les \u00e9v\u00e9nements g\u00e9opolitiques, \u00e9conomiques et technologiques majeurs. Enti\u00e8rement autonome, elle fonctionne sans aucun service cloud \u2014 toute l\'intelligence artificielle tourne en local via Ollama.'),
    emptyLine(),
    heading2('Mission'),
    richPara([
      { text: 'Agr\u00e9ger', bold: true }, { text: ' 15+ sources de donn\u00e9es h\u00e9t\u00e9rog\u00e8nes (RSS, API financi\u00e8res, satellites, march\u00e9s de pr\u00e9diction), ' },
      { text: 'analyser', bold: true }, { text: ' chaque \u00e9v\u00e9nement via une IA locale dual-lane, ' },
      { text: 'pr\u00e9dire', bold: true }, { text: ' les cons\u00e9quences g\u00e9opolitiques et financi\u00e8res, et ' },
      { text: 'trader', bold: true }, { text: ' virtuellement sur les march\u00e9s de pr\u00e9diction \u2014 le tout en boucle ferm\u00e9e, 24h/24.' },
    ]),
    emptyLine(),
    heading2('Chiffres cl\u00e9s'),
    createTable(
      ['M\u00e9trique', 'Valeur'],
      [
        ['Sources de donn\u00e9es actives', '15+ collectors'],
        ['Entit\u00e9s suivies (personnalit\u00e9s, organisations)', '139'],
        ['Tickers financiers track\u00e9s', '100+ (indices, crypto, commodities)'],
        ['Mod\u00e8les IA', '2 (Qwen2.5 7B + 14B, permanent)'],
        ['Pattern detectors', '10 types de signaux Oracle'],
        ['Pages dashboard', '7 vues interactives'],
        ['Endpoints API', '40+'],
        ['Langues', 'Fran\u00e7ais / English (i18n)'],
      ],
      [50, 50]
    ),
    emptyLine(),
    heading2('Stack technique'),
    bullet('Backend : Node.js + Express + Socket.IO (real-time)'),
    bullet('Base de donn\u00e9es : SQLite (WAL mode) \u2014 30+ tables, 40+ index'),
    bullet('IA locale : Ollama avec architecture dual-lane (T1: 7B rapide, T2: 14B profond)'),
    bullet('Frontend : HTML/CSS/JS vanilla, glass-morphism design, responsive'),
    bullet('Pas de framework frontend \u2014 z\u00e9ro d\u00e9pendance, performance maximale'),
    pageBreak(),
  ];
}

// ─── Section 2: Architecture ─────────────────────────────────────
function buildSection2() {
  return [
    heading1('2. Architecture Technique'),
    para('L\'architecture de Pulse World repose sur un pipeline de donn\u00e9es en temps r\u00e9el, avec une s\u00e9paration claire entre la collecte, l\'analyse IA, le moteur de pr\u00e9diction (Oracle) et le trading virtuel.'),
    emptyLine(),
    heading2('2.1 Vue d\'ensemble du pipeline'),
    emptyLine(),
    para('\u250c\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2510   \u250c\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2510   \u250c\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2510   \u250c\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2510', { color: BLUE }),
    para('\u2502  15+ COLLECTORS \u2502\u2500\u25b6\u2502  PRE-SCORER    \u2502\u2500\u25b6\u2502  DUAL-LANE AI  \u2502\u2500\u25b6\u2502  ORACLE ENGINE \u2502', { color: BLUE }),
    para('\u2502  RSS, GDELT,    \u2502   \u2502  Score 0-100   \u2502   \u2502  T1: 7B (3-7s) \u2502   \u2502  Predictions   \u2502', { color: BLUE }),
    para('\u2502  FIRMS, USGS... \u2502   \u2502  Filter < 25   \u2502   \u2502  T2: 14B (20s) \u2502   \u2502  Resolution    \u2502', { color: BLUE }),
    para('\u2514\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2518   \u2514\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2518   \u2514\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2518   \u2514\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2518', { color: BLUE }),
    para('        \u2502                                         \u2502                      \u2502', { color: BLUE }),
    para('        \u2514\u2500\u2500\u2500\u2500\u2500\u2500\u2500 Socket.IO \u2500\u2500\u2500\u2500\u2500\u25b6 DASHBOARD \u25c0\u2500\u2500\u2500\u2500\u2500\u2518       TRADER \u25c0\u2500\u2500\u2500\u2500\u2518', { color: BLUE }),
    emptyLine(),
    heading2('2.2 Dual-Lane Ollama Architecture'),
    para('Le syst\u00e8me utilise deux voies de traitement IA ind\u00e9pendantes, chacune avec son propre mod\u00e8le charg\u00e9 en permanence (keep_alive: -1). Aucun swap de mod\u00e8le \u2014 les deux lanes tournent en parall\u00e8le.'),
    emptyLine(),
    createTable(
      ['Propri\u00e9t\u00e9', 'T1 \u2014 Fast Lane', 'T2 \u2014 Deep Lane'],
      [
        ['Mod\u00e8le', 'Qwen2.5 7B (q4_K_M)', 'Qwen2.5 14B (Q8_0)'],
        ['M\u00e9moire', 'GPU (8 GB VRAM)', 'CPU offload (64 GB RAM)'],
        ['Vitesse', '3\u20137 secondes', '20\u201330 secondes'],
        ['Max/heure', '120 appels', '30 appels'],
        ['Queue max', '500', '50'],
        ['Tokens output', '512', '1024'],
        ['Usage', 'Analyse d\'\u00e9v\u00e9nements, scoring', 'Pr\u00e9dictions, r\u00e9sum\u00e9s, trading'],
        ['Priorit\u00e9', 'Normal', 'critical > high > normal > low'],
      ],
      [30, 35, 35]
    ),
    emptyLine(),
    heading2('2.3 Configuration machine'),
    bullet('GPU : 8 GB VRAM \u2014 h\u00e9berge le mod\u00e8le 7B en permanence'),
    bullet('RAM : 64 GB \u2014 CPU offloading pour le mod\u00e8le 14B'),
    bullet('Stockage : SQLite en mode WAL (Write-Ahead Logging) pour lectures concurrentes'),
    bullet('OS : Windows 10, Ollama local'),
    pageBreak(),
  ];
}

// ─── Section 3: Sources de Données ───────────────────────────────
function buildSection3() {
  return [
    heading1('3. Sources de Donn\u00e9es'),
    para('Pulse World agr\u00e8ge 15 sources de donn\u00e9es h\u00e9t\u00e9rog\u00e8nes, chacune avec sa fr\u00e9quence de collecte, sa logique de d\u00e9duplication et son syst\u00e8me de filtrage par entit\u00e9.'),
    emptyLine(),
    heading2('3.1 Tableau des collectors'),
    createTable(
      ['Source', 'Type', 'Fr\u00e9quence', 'Donn\u00e9es collect\u00e9es'],
      [
        ['RSS', 'Actualit\u00e9s', '5 min', '70+ flux (BBC, CNN, Reuters, France24, Al Jazeera...)'],
        ['GDELT', 'Global Events', '15 min', '\u00c9v\u00e9nements mondiaux, entit\u00e9 matching par keywords'],
        ['Wikipedia', 'Edit Tracking', '30 min', 'Activit\u00e9 \u00e9ditoriale sur 139 pages d\'entit\u00e9s'],
        ['HackerNews', 'Tech News', '30 min', 'Top 30 stories avec entity extraction'],
        ['Yahoo Finance', 'March\u00e9s', '5 min', '100+ tickers, OHLCV, Fear & Greed Index'],
        ['Finnhub', 'Finance', '2h', 'News entreprises, insider trading, earnings'],
        ['Polymarket', 'Prediction Markets', '2h', 'March\u00e9s de pr\u00e9diction, prix YES/NO, volumes'],
        ['Calendar', '\u00c9conomique', '6h', 'Earnings, \u00e9v\u00e9nements scheduled, IPOs'],
        ['Google Trends', 'Search Data', '6h', 'Spikes de recherche par entit\u00e9'],
        ['FRED', 'Macro\u00e9conomie', '12h', '17 s\u00e9ries (GDP, inflation, ch\u00f4mage, taux...)'],
        ['USGS', 'S\u00e9ismes', '15 min', 'Tremblements de terre M4.5+ en temps r\u00e9el'],
        ['NASA FIRMS', 'Satellite', '1h', 'Anomalies thermiques (feux, frappes, volcans)'],
        ['Market Analyzer', 'Correlations', 'Real-time', 'Corr\u00e9lations event\u2192march\u00e9 automatiques'],
        ['Reddit', 'Social (pr\u00e9par\u00e9)', 'N/A', 'Framework pr\u00eat, en attente API credentials'],
      ],
      [17, 16, 12, 55]
    ),
    emptyLine(),
    heading2('3.2 Gestion intelligente du volume'),
    para('Chaque collector impl\u00e9mente sa propre strat\u00e9gie de filtrage pour \u00e9viter la surcharge :'),
    richBullet([{ text: 'NASA FIRMS : ', bold: true }, { text: 'Filtre brightness \u2265 450, clustering 100 km, classification visible/background. R\u00e9duit ~43 000 points satellite \u00e0 ~226 \u00e9v\u00e9nements visibles.' }]),
    richBullet([{ text: 'Finnhub : ', bold: true }, { text: 'Cap 50 news/cycle, groupement insider par personne/ticker/jour, filtre par entit\u00e9 match.' }]),
    richBullet([{ text: 'GDELT : ', bold: true }, { text: 'Queries group\u00e9es par r\u00e9gion pour les entit\u00e9s HIGH, individuelles pour ULTRA.' }]),
    richBullet([{ text: 'D\u00e9duplication : ', bold: true }, { text: 'Hash de titre + URL source, multi-source merging pour consolider les articles similaires.' }]),
    pageBreak(),
  ];
}

// ─── Section 4: Entités ──────────────────────────────────────────
function buildSection4() {
  return [
    heading1('4. Syst\u00e8me d\'Entit\u00e9s'),
    para('Au c\u0153ur de Pulse World se trouve un r\u00e9f\u00e9rentiel de 139 entit\u00e9s mondiales (personnalit\u00e9s, organisations, pays) structur\u00e9es par cat\u00e9gorie, influence et r\u00e9gion. Chaque \u00e9v\u00e9nement collect\u00e9 est automatiquement li\u00e9 aux entit\u00e9s qu\'il mentionne.'),
    emptyLine(),
    heading2('4.1 Cat\u00e9gories'),
    createTable(
      ['Cat\u00e9gorie', 'Exemples', 'Nombre'],
      [
        ['Politics / Geopolitics', 'Donald Trump, Vladimir Poutine, Narendra Modi, Macron', '~50'],
        ['Technology', 'Mark Zuckerberg, Elon Musk, Jensen Huang, Lisa Su', '~29'],
        ['Finance', 'Jamie Dimon, Jerome Powell, Warren Buffett', '~34'],
        ['Military / Defense', 'Lloyd Austin, S\u00e9bastien Lecornu, Dong Jun', '~11'],
        ['Organizations', 'Federal Reserve, ONU, OTAN, OPEC+, WHO', '~15'],
      ],
      [25, 50, 25]
    ),
    emptyLine(),
    heading2('4.2 Niveaux d\'influence'),
    richBullet([{ text: 'ULTRA : ', bold: true, color: RED }, { text: 'Entit\u00e9s de premier plan mondial (Trump, Poutine, Xi Jinping). Requ\u00eates GDELT individuelles, priorit\u00e9 maximale.' }]),
    richBullet([{ text: 'HIGH : ', bold: true, color: ORANGE }, { text: 'Leaders r\u00e9gionaux, CEOs majeurs (Macron, Tim Cook). Requ\u00eates group\u00e9es par r\u00e9gion.' }]),
    richBullet([{ text: 'MEDIUM : ', bold: true, color: GREEN }, { text: 'Personnalit\u00e9s d\'int\u00e9r\u00eat (analystes, minist\u00e8res). Matching passif uniquement.' }]),
    emptyLine(),
    heading2('4.3 R\u00e9gions couvertes'),
    bullet('NORTH_AMERICA \u2014 \u00c9tats-Unis, Canada, Mexique'),
    bullet('EUROPE \u2014 France, Allemagne, Royaume-Uni, Italie, Espagne'),
    bullet('ASIA \u2014 Chine, Inde, Japon, Cor\u00e9e du Sud, Singapour'),
    bullet('MIDDLE_EAST \u2014 Isra\u00ebl, Iran, Arabie Saoudite, Turquie'),
    bullet('LATIN_AMERICA \u2014 Br\u00e9sil, Argentine, Colombie'),
    bullet('AFRICA \u2014 Afrique du Sud, Nigeria, \u00c9gypte'),
    bullet('GLOBAL \u2014 Organisations internationales'),
    emptyLine(),
    heading2('4.4 Fonctionnalit\u00e9s par entit\u00e9'),
    bullet('Keywords primaires et secondaires pour le matching automatique'),
    bullet('Page Wikipedia associ\u00e9e (suivi des \u00e9ditions en temps r\u00e9el)'),
    bullet('Tickers financiers li\u00e9s (ex: Tim Cook \u2192 AAPL)'),
    bullet('Historique de corr\u00e9lations event\u2192march\u00e9'),
    bullet('Exposition aux pr\u00e9dictions Oracle actives'),
    pageBreak(),
  ];
}

// ─── Section 5: Pipeline IA ──────────────────────────────────────
function buildSection5() {
  return [
    heading1('5. Pipeline d\'Analyse IA'),
    para('Chaque \u00e9v\u00e9nement collect\u00e9 traverse un pipeline d\'enrichissement en plusieurs \u00e9tapes, de la pr\u00e9-\u00e9valuation heuristique \u00e0 l\'analyse compl\u00e8te par LLM local.'),
    emptyLine(),
    heading2('5.1 Pre-Scorer (heuristique rapide)'),
    para('Avant d\'\u00eatre envoy\u00e9 au LLM, chaque \u00e9v\u00e9nement re\u00e7oit un score pr\u00e9liminaire bas\u00e9 sur 10 facteurs :'),
    bullet('Fiabilit\u00e9 de la source (Reuters/AP > blog inconnu)'),
    bullet('Niveau d\'influence des entit\u00e9s mentionn\u00e9es'),
    bullet('R\u00e9cence de l\'\u00e9v\u00e9nement'),
    bullet('Pr\u00e9sence de mots-cl\u00e9s \u00e0 fort impact'),
    bullet('Nombre de sources multiples confirmant l\'info'),
    emptyLine(),
    richPara([{ text: 'Seuil : ', bold: true }, { text: 'Les \u00e9v\u00e9nements avec un pre-score < 25 sont class\u00e9s LOW et exclus de la queue d\'analyse IA. Cela r\u00e9duit la charge LLM de ~60%.' }]),
    emptyLine(),
    heading2('5.2 Analyse T1 (Qwen2.5 7B \u2014 fast lane)'),
    para('L\'analyse compl\u00e8te produit un objet JSON structur\u00e9 contenant :'),
    createTable(
      ['Champ', 'Description', 'Exemple'],
      [
        ['impact_score', 'Score d\'importance 0\u2013100', '72'],
        ['summary_fr', 'R\u00e9sum\u00e9 fran\u00e7ais (\u2264 120 caract\u00e8res)', 'L\'Iran accepte un accord nucl\u00e9aire pr\u00e9liminaire...'],
        ['summary_en', 'R\u00e9sum\u00e9 anglais (\u2264 200 caract\u00e8res)', 'Iran agrees to preliminary nuclear deal...'],
        ['category', 'Classification', 'geopolitics, economy, technology...'],
        ['sentiment', 'Analyse de tonalit\u00e9', 'very_negative \u2192 very_positive'],
        ['affected_regions', 'R\u00e9gions impact\u00e9es', 'MIDDLE_EAST, EUROPE'],
        ['why_it_matters', 'Explication FR (\u2264 200 chars)', 'Cela pourrait lever les sanctions...'],
        ['potential_impact', 'Cons\u00e9quences projet\u00e9es', 'Hausse du p\u00e9trole probable'],
        ['prediction_impact', 'Lien avec pr\u00e9dictions actives', 'confirms / weakens / neutral'],
      ],
      [20, 35, 45]
    ),
    emptyLine(),
    heading2('5.3 R\u00e9sum\u00e9s horaires & mondiaux'),
    richBullet([{ text: 'Hourly Summaries : ', bold: true }, { text: 'G\u00e9n\u00e9r\u00e9s chaque heure, agr\u00e8gent les top events (score \u2265 60) en un r\u00e9sum\u00e9 FR/EN concis.' }]),
    richBullet([{ text: 'World Summary : ', bold: true }, { text: 'Synth\u00e8se globale \u00e0 la demande, int\u00e9grant \u00e9v\u00e9nements majeurs + contexte des pr\u00e9dictions actives.' }]),
    emptyLine(),
    heading2('5.4 Article Fetcher & Cache'),
    para('Pour enrichir l\'analyse, le syst\u00e8me r\u00e9cup\u00e8re le texte complet des articles via leur URL source. Un cache LRU (200 entr\u00e9es) \u00e9vite les re-downloads, et le texte est tronqu\u00e9 \u00e0 1000 caract\u00e8res pour le T1 (2000 pour le T2).'),
    pageBreak(),
  ];
}

// ─── Section 6: Oracle Engine ────────────────────────────────────
function buildSection6() {
  return [
    heading1('6. Moteur Oracle \u2014 Pr\u00e9dictions Autonomes'),
    para('Le moteur Oracle est le c\u0153ur pr\u00e9dictif de Pulse World. Il d\u00e9tecte des patterns, g\u00e9n\u00e8re des pr\u00e9dictions probabilistes, les r\u00e9sout automatiquement, et s\'auto-am\u00e9liore via un cycle d\'apprentissage hebdomadaire.'),
    emptyLine(),
    heading2('6.1 Pattern Detection (10 d\u00e9tecteurs)'),
    para('Le syst\u00e8me g\u00e9n\u00e8re des oracle_signals \u00e0 partir de patterns d\u00e9tect\u00e9s dans le flux de donn\u00e9es :'),
    emptyLine(),
    createTable(
      ['#', 'D\u00e9tecteur', 'Condition', 'Source'],
      [
        ['1', 'Media Escalation', 'Entit\u00e9 dans 5+ articles en 6h (ratio \u2265 2x)', 'RSS, GDELT'],
        ['2', 'Sentiment Shift', '\u22653 articles en 6h, delta sentiment \u2265 0.5', 'AI Analysis'],
        ['3', 'Wiki Spike', '\u22653 \u00e9ditions en 24h, ratio \u2265 2x', 'Wikipedia'],
        ['4', 'Recurring Correlation', 'M\u00eame paire entit\u00e9\u2192ticker en 6h', 'Market Analyzer'],
        ['5', 'Extreme Fear/Greed', 'Percentile historique \u2265 80% ou \u2264 20%', 'Finance'],
        ['6', 'Multi-Source Convergence', '\u22653 sources diff\u00e9rentes pour m\u00eame entit\u00e9', 'All'],
        ['7', 'Polymarket Divergence', 'Oracle vs march\u00e9 > 25%, volume > $10K', 'Polymarket'],
        ['8', 'Search Spike', 'Ratio \u2265 2x, int\u00e9r\u00eat > 30%', 'Google Trends'],
        ['9', 'Macro Alert', 'Variation FRED > 0.5%', 'FRED'],
        ['10', 'Scheduled Event', 'Lookahead 48h', 'Calendar'],
      ],
      [5, 22, 43, 30]
    ),
    emptyLine(),
    heading2('6.2 G\u00e9n\u00e9ration de pr\u00e9dictions'),
    para('Toutes les heures, le g\u00e9n\u00e9rateur consomme les signaux accumul\u00e9s et produit 1 \u00e0 5 pr\u00e9dictions via le T2 (14B). Chaque pr\u00e9diction contient :'),
    bullet('Titre descriptif (valid\u00e9 anti-tautologie)'),
    bullet('Probabilit\u00e9 (mod\u00e9r\u00e9e vers 0.5 par facteur 0.65 pour \u00e9viter la surconfiance)'),
    bullet('Fen\u00eatre temporelle (1\u201390 jours)'),
    bullet('Type : geopolitical, market, economic, diplomatic, military...'),
    emptyLine(),
    heading3('Arbres de cons\u00e9quences (depth 0\u21923)'),
    para('Chaque pr\u00e9diction primaire g\u00e9n\u00e8re jusqu\'\u00e0 3 pr\u00e9dictions secondaires (cons\u00e9quences), formant un arbre hi\u00e9rarchique. Exemple :'),
    richBullet([{ text: 'Depth 0 : ', bold: true }, { text: '"L\'Iran signe un accord nucl\u00e9aire pr\u00e9liminaire" (p=0.45)' }]),
    richBullet([{ text: 'Depth 1 : ', bold: true }, { text: '"Lev\u00e9e partielle des sanctions p\u00e9troli\u00e8res" (p=0.35)' }], 1),
    richBullet([{ text: 'Depth 2 : ', bold: true }, { text: '"Baisse du prix du baril sous $60" (p=0.25)' }], 2),
    emptyLine(),
    heading2('6.3 R\u00e9solution automatique'),
    para('Toutes les 30 minutes, le resolver v\u00e9rifie les pr\u00e9dictions actives via 4 m\u00e9canismes :'),
    richBullet([{ text: 'Event Matching : ', bold: true }, { text: 'Extraction de keywords, similarit\u00e9 \u2265 40% avec \u00e9v\u00e9nements r\u00e9cents' }]),
    richBullet([{ text: 'Market Movement : ', bold: true }, { text: 'Mouvement de ticker \u2265 2% dans la direction pr\u00e9dite' }]),
    richBullet([{ text: 'Expiration : ', bold: true }, { text: 'Fen\u00eatre temporelle \u00e9coul\u00e9e sans r\u00e9solution' }]),
    richBullet([{ text: 'AI Judgment : ', bold: true }, { text: 'Appel Ollama pour les cas ambigus (max 5/run)' }]),
    emptyLine(),
    heading2('6.4 Calibration & Brier Score'),
    para('Le scoring quotidien calcule la calibration sur 10 buckets de probabilit\u00e9 (0\u20130.1, 0.1\u20130.2, ..., 0.9\u20131.0). Le Brier Score mesure la pr\u00e9cision : plus il est bas, meilleure est la calibration (cible < 0.20).'),
    emptyLine(),
    heading2('6.5 Auto-am\u00e9lioration (cycle hebdomadaire)'),
    para('Chaque lundi \u00e0 00h05, un cycle complet d\'am\u00e9lioration s\'ex\u00e9cute :'),
    richBullet([{ text: 'Error Analyzer : ', bold: true }, { text: 'Classifie les \u00e9checs (TIMING_ERROR, OVERCONFIDENT, WRONG_DIRECTION, SIGNAL_NOISE...)' }]),
    richBullet([{ text: 'Auto-Tuner : ', bold: true }, { text: 'Ajuste les seuils des pattern detectors (ex: minArticles 5\u21926 si trop de SIGNAL_NOISE)' }]),
    richBullet([{ text: 'Report Generator : ', bold: true }, { text: 'G\u00e9n\u00e8re un rapport hebdomadaire en fran\u00e7ais (performances, le\u00e7ons, ajustements)' }]),
    pageBreak(),
  ];
}

// ─── Section 7: Simulateur ───────────────────────────────────────
function buildSection7() {
  return [
    heading1('7. Simulateur de Trading Polymarket'),
    para('Pulse World int\u00e8gre un simulateur de trading virtuel qui parie sur les march\u00e9s de pr\u00e9diction Polymarket. Le syst\u00e8me s\u00e9lectionne les march\u00e9s o\u00f9 l\'Oracle diverge significativement du consensus de march\u00e9, et apprend de ses erreurs.'),
    emptyLine(),
    heading2('7.1 S\u00e9lection des march\u00e9s'),
    para('Le trader s\u00e9lectionne les march\u00e9s candidats selon des crit\u00e8res stricts :'),
    bullet('Divergence minimum : 15% entre l\'estimation Oracle et le prix march\u00e9'),
    bullet('Volume minimum : $50K (liquidit\u00e9 suffisante)'),
    bullet('Horizon : \u2265 48h avant expiration'),
    bullet('Filtre sports : exclusion automatique (NHL, NBA, NFL, FIFA, UFC...)'),
    bullet('Maximum : 20 positions ouvertes simultan\u00e9ment'),
    emptyLine(),
    heading2('7.2 Ex\u00e9cution & Suivi'),
    bullet('Mise : 10\u20ac virtuel par pari'),
    bullet('Cycle : toutes les 4 heures (6 runs/jour)'),
    bullet('Suivi des prix : mise \u00e0 jour toutes les 2h'),
    bullet('Snapshot portfolio : quotidien \u00e0 minuit'),
    bullet('Maximum 3 analyses IA par cycle (timeout 60s chacune)'),
    emptyLine(),
    heading2('7.3 Learner Module'),
    para('Apr\u00e8s chaque r\u00e9solution de pari, le module d\'apprentissage analyse :'),
    bullet('Paris profitables vs perdants'),
    bullet('Calibration de confiance par cat\u00e9gorie (politics, crypto, tech...)'),
    bullet('Efficacit\u00e9 des signaux utilis\u00e9s'),
    bullet('Ajustement automatique des seuils de trading'),
    emptyLine(),
    heading2('7.4 M\u00e9triques track\u00e9es'),
    createTable(
      ['M\u00e9trique', 'Description'],
      [
        ['Win Rate', 'Pourcentage de paris gagnants'],
        ['ROI', 'Retour sur investissement cumul\u00e9'],
        ['P&L', 'Profit & Loss par p\u00e9riode'],
        ['Avg Odds', 'Odds moyens \u00e0 l\'entr\u00e9e'],
        ['Category Performance', 'Win rate par domaine (politics, crypto...)'],
        ['Lessons', 'Le\u00e7ons extraites des erreurs'],
      ],
      [30, 70]
    ),
    pageBreak(),
  ];
}

// ─── Section 8: Interface Utilisateur ────────────────────────────
function buildSection8() {
  return [
    heading1('8. Interface Utilisateur'),
    para('Le dashboard Pulse World offre 7 pages interactives avec un design glass-morphism, des mises \u00e0 jour en temps r\u00e9el via Socket.IO, et un support bilingue fran\u00e7ais/anglais.'),
    emptyLine(),
    heading2('8.1 Pages du dashboard'),
    createTable(
      ['Page', 'Description', 'Fonctionnalit\u00e9s cl\u00e9s'],
      [
        ['Dashboard', 'Fil d\'actualit\u00e9s en temps r\u00e9el', 'Filtres source/cat\u00e9gorie/r\u00e9gion, score impact, trending entities, ticker bar'],
        ['Carte', 'Carte interactive mondiale', 'Localisation des entit\u00e9s, densit\u00e9 d\'\u00e9v\u00e9nements, heat map'],
        ['March\u00e9s', 'Dashboard financier', 'Indices, crypto, Fear & Greed, corr\u00e9lations, anomalies, graphiques'],
        ['R\u00e9sum\u00e9s', 'Synth\u00e8ses horaires IA', 'Timeline scrollable, top events, toggle FR/EN'],
        ['Cat\u00e9gories', '\u00c9v\u00e9nements par domaine', 'Cards par cat\u00e9gorie, top entit\u00e9s, top events par carte'],
        ['Entit\u00e9', 'Fiche d\u00e9taill\u00e9e', 'Profil, \u00e9v\u00e9nements, tickers, wiki activity, pr\u00e9dictions, corr\u00e9lations'],
        ['Oracle', 'Centre de pr\u00e9dictions', '9 onglets : Tree, Timeline, Signals, Calendar, Calibration, Reports, Simulator, Trends, New'],
      ],
      [15, 25, 60]
    ),
    emptyLine(),
    heading2('8.2 Design & UX'),
    bullet('Glass-morphism : fond flou, bordures translucides, effet de profondeur'),
    bullet('Dark theme avec accents color\u00e9s par cat\u00e9gorie'),
    bullet('Responsive : adapt\u00e9 desktop et tablette'),
    bullet('Badges contextuels : CONFLIT (FIRMS), BUY/SELL (Finnhub), magnitude (USGS), tendance (FRED)'),
    bullet('Tooltips informatifs sur chaque m\u00e9trique'),
    bullet('Animations : badge LIVE pulsant, spinners de chargement'),
    emptyLine(),
    heading2('8.3 Temps r\u00e9el (Socket.IO)'),
    para('Le serveur pousse les mises \u00e0 jour en temps r\u00e9el via Socket.IO :'),
    bullet('event:new \u2014 Nouvel \u00e9v\u00e9nement dans le flux'),
    bullet('market:update \u2014 Mise \u00e0 jour de prix / anomalie d\u00e9tect\u00e9e'),
    bullet('oracle:predictions \u2014 Nouvelle pr\u00e9diction g\u00e9n\u00e9r\u00e9e'),
    bullet('oracle:signals \u2014 Nouveau signal Oracle d\u00e9tect\u00e9'),
    bullet('oracle:resolutions \u2014 Pr\u00e9diction r\u00e9solue'),
    bullet('ai_status \u2014 \u00c9tat de la queue d\'analyse IA'),
    emptyLine(),
    heading2('8.4 Internationalisation (i18n)'),
    para('200+ cl\u00e9s de traduction couvrant l\'int\u00e9gralit\u00e9 de l\'interface. Bascule FR/EN instantan\u00e9e via le toggle en haut \u00e0 droite. Fallback anglais si cl\u00e9 manquante.'),
    pageBreak(),
  ];
}

// ─── Section 9: Performances ─────────────────────────────────────
function buildSection9() {
  return [
    heading1('9. Performances & Chiffres Cl\u00e9s'),
    emptyLine(),
    heading2('9.1 Volume de donn\u00e9es'),
    createTable(
      ['M\u00e9trique', 'Valeur', 'P\u00e9riode'],
      [
        ['\u00c9v\u00e9nements collect\u00e9s', '12 000+', 'Depuis le lancement'],
        ['Analyses IA compl\u00e9t\u00e9es', '3 200+', 'Depuis Phase 2B'],
        ['R\u00e9sum\u00e9s horaires', '87+', 'Depuis Phase 2B'],
        ['Corr\u00e9lations event\u2192march\u00e9', '15 000+', 'Depuis Phase 2A'],
        ['Pr\u00e9dictions g\u00e9n\u00e9r\u00e9es', '200+', 'Depuis Phase 3'],
        ['Oracle signals', '1 000+', 'Depuis Phase 3'],
        ['Paris virtuels', '50+', 'Depuis Phase 9'],
      ],
      [40, 30, 30]
    ),
    emptyLine(),
    heading2('9.2 Performance technique'),
    createTable(
      ['Op\u00e9ration', 'Latence', 'D\u00e9tail'],
      [
        ['Analyse T1 (7B)', '3\u20137 secondes', '~120/heure max'],
        ['Pr\u00e9diction T2 (14B)', '20\u201330 secondes', '~30/heure max'],
        ['R\u00e9sum\u00e9 horaire', '30\u201360 secondes', '1/heure'],
        ['Rapport hebdomadaire', '60\u201390 secondes', '1/semaine'],
        ['Pre-scoring', '< 1 ms', 'Heuristique, pas de LLM'],
        ['Pattern detection', '< 100 ms', '10 d\u00e9tecteurs en s\u00e9rie'],
        ['Collection RSS (70+ feeds)', '5\u201315 secondes', 'Parall\u00e8le avec timeout'],
        ['FIRMS (43K points)', '3\u20134 secondes', 'Clustering + filtrage'],
      ],
      [35, 20, 45]
    ),
    emptyLine(),
    heading2('9.3 Base de donn\u00e9es'),
    bullet('30+ tables SQLite en mode WAL'),
    bullet('40+ index pour l\'optimisation des requ\u00eates'),
    bullet('R\u00e9tention : \u00e9v\u00e9nements infinie, stats 90 jours rolling'),
    bullet('Taille DB : ~100-500 MB selon le volume'),
    emptyLine(),
    heading2('9.4 API REST'),
    para('40+ endpoints couvrant tous les domaines :'),
    createTable(
      ['Domaine', 'Endpoints', 'Exemples'],
      [
        ['Events & Entities', '8', '/api/events, /api/entities/top, /api/entities/search'],
        ['AI Analysis', '7', '/api/ai/status, /api/ai/hourly-summaries, /api/ai/world-summary'],
        ['Markets', '6', '/api/markets/overview, /api/markets/correlations, /api/markets/fear-greed'],
        ['Oracle & Predictions', '15', '/api/predictions/tree, /api/oracle/calibration, /api/oracle/reports'],
        ['Simulator', '10', '/api/simulator/bets, /api/simulator/portfolio, /api/simulator/lessons'],
        ['Data Sources', '8', '/api/calendar, /api/trends, /api/fred, /api/polymarket'],
      ],
      [25, 12, 63]
    ),
    pageBreak(),
  ];
}

// ─── Section 10: Évolutions Futures ──────────────────────────────
function buildSection10() {
  return [
    heading1('10. \u00c9volutions Futures'),
    para('Pulse World est con\u00e7u de mani\u00e8re modulaire, permettant l\'ajout progressif de fonctionnalit\u00e9s. Voici la roadmap des prochaines phases :'),
    emptyLine(),
    heading2('Court terme (Q1\u2013Q2 2026)'),
    emptyLine(),
    richBullet([{ text: 'Phase 10 \u2014 Social Media Avanc\u00e9 : ', bold: true, color: BLUE }, { text: 'Int\u00e9gration Twitter/X pour l\'analyse de sentiment en temps r\u00e9el. Activation du collector Reddit via streaming API. D\u00e9tection de viralit\u00e9 et de narratifs \u00e9mergents.' }]),
    emptyLine(),
    richBullet([{ text: 'Phase 11 \u2014 Multi-LLM Fallback : ', bold: true, color: BLUE }, { text: 'Support pour plusieurs providers LLM (OpenAI, Anthropic) en fallback quand le GPU local est satur\u00e9. Routing intelligent entre local (gratuit, rapide) et cloud (payant, haute capacit\u00e9).' }]),
    emptyLine(),
    richBullet([{ text: 'Phase 12 \u2014 Alertes Push : ', bold: true, color: BLUE }, { text: 'Notifications Email, Telegram et Discord sur \u00e9v\u00e9nements \u00e0 fort impact, d\u00e9clenchements de pr\u00e9dictions, et r\u00e9solutions majeures. Seuils configurables par entit\u00e9.' }]),
    emptyLine(),
    heading2('Moyen terme (Q3\u2013Q4 2026)'),
    emptyLine(),
    richBullet([{ text: 'Phase 13 \u2014 API Publique : ', bold: true, color: PURPLE }, { text: 'API RESTful avec authentification (JWT), rate limiting, et documentation OpenAPI/Swagger. Webhooks pour int\u00e9gration externe. Permettrait \u00e0 des applications tierces de consommer les pr\u00e9dictions Oracle.' }]),
    emptyLine(),
    richBullet([{ text: 'Phase 14 \u2014 Application Mobile : ', bold: true, color: PURPLE }, { text: 'Progressive Web App (PWA) ou application React Native. Dashboard compact, notifications push natives, mode offline avec sync.' }]),
    emptyLine(),
    richBullet([{ text: 'Phase 15 \u2014 Backtesting Engine : ', bold: true, color: PURPLE }, { text: 'Rejeu historique des pr\u00e9dictions sur des donn\u00e9es pass\u00e9es. Optimisation des strat\u00e9gies de trading. Validation statistique des pattern detectors.' }]),
    emptyLine(),
    heading2('Long terme (2027+)'),
    emptyLine(),
    richBullet([{ text: 'Phase 16 \u2014 Multi-Utilisateurs : ', bold: true, color: TEAL }, { text: 'Comptes utilisateurs, watchlists personnalis\u00e9es par entit\u00e9, seuils d\'alerte custom. Dashboard partageable avec permissions.' }]),
    emptyLine(),
    richBullet([{ text: 'Phase 17 \u2014 NLP Avanc\u00e9 : ', bold: true, color: TEAL }, { text: 'Named Entity Recognition (NER) pour d\u00e9couverte automatique de nouvelles entit\u00e9s. Extraction de relations causales. Construction de graphes de connaissance.' }]),
    emptyLine(),
    richBullet([{ text: 'Phase 18 \u2014 Geospatial Intelligence : ', bold: true, color: TEAL }, { text: 'Carte enrichie avec clustering d\'\u00e9v\u00e9nements, heatmaps dynamiques, overlays satellite (FIRMS, USGS). Timeline g\u00e9ographique anim\u00e9e.' }]),
    emptyLine(),
    richBullet([{ text: 'Phase 19 \u2014 F\u00e9d\u00e9ration de donn\u00e9es : ', bold: true, color: TEAL }, { text: 'Partage peer-to-peer d\'\u00e9v\u00e9nements entre instances Pulse World. R\u00e9seau d\u00e9centralis\u00e9 de monitoring avec consensus Oracle distribu\u00e9.' }]),
    pageBreak(),
  ];
}

// ─── Section 11: Compétences démontrées ──────────────────────────
function buildSection11() {
  return [
    heading1('11. Comp\u00e9tences D\u00e9montr\u00e9es'),
    para('Ce projet d\u00e9montre un large spectre de comp\u00e9tences en ing\u00e9nierie logicielle :'),
    emptyLine(),
    heading2('Architecture & Backend'),
    bullet('Design d\'un pipeline de donn\u00e9es real-time multi-sources'),
    bullet('Architecture dual-lane pour inf\u00e9rence LLM locale avec gestion de priorit\u00e9s'),
    bullet('Syst\u00e8me de queue avec priority scheduling, retry logic, dead letter queue'),
    bullet('API REST compl\u00e8te (40+ endpoints) avec pagination, filtres, et agr\u00e9gation'),
    bullet('WebSocket (Socket.IO) pour push real-time bidirectionnel'),
    bullet('SQLite WAL mode avec 30+ tables et 40+ index optimis\u00e9s'),
    emptyLine(),
    heading2('Intelligence Artificielle'),
    bullet('Prompt engineering structur\u00e9 pour extraction JSON fiable'),
    bullet('Calibration probabiliste (Brier Score, 10 buckets)'),
    bullet('Boucle d\'auto-am\u00e9lioration : error analysis \u2192 tuning \u2192 reporting'),
    bullet('Arbres de pr\u00e9diction hi\u00e9rarchiques (cons\u00e9quences multi-niveaux)'),
    bullet('Pre-scoring heuristique pour optimisation de la charge LLM'),
    emptyLine(),
    heading2('Data Engineering'),
    bullet('Int\u00e9gration de 15+ APIs h\u00e9t\u00e9rog\u00e8nes (REST, RSS, satellite, financial)'),
    bullet('D\u00e9duplication multi-strat\u00e9gie (hash, URL, fuzzy matching)'),
    bullet('Clustering g\u00e9ographique (Haversine distance pour FIRMS)'),
    bullet('D\u00e9tection d\'anomalies (volume spikes, price movements)'),
    bullet('Corr\u00e9lation automatique event \u2192 march\u00e9 avec confidence scoring'),
    emptyLine(),
    heading2('Frontend & UX'),
    bullet('Dashboard interactif 7 pages sans framework (vanilla JS)'),
    bullet('Design glass-morphism professionnel avec dark theme'),
    bullet('Internationalisation compl\u00e8te (200+ cl\u00e9s FR/EN)'),
    bullet('Visualisations : graphiques temps r\u00e9el, timeline, arbres, carte interactive'),
    bullet('Responsive design, filtres dynamiques, pagination infinie'),
    emptyLine(),
    heading2('DevOps & Optimisation'),
    bullet('Gestion m\u00e9moire GPU/RAM pour dual-model inference'),
    bullet('Staggered startup pour \u00e9viter les pics de charge'),
    bullet('Configuration hot-reload (models.json, oracle_config)'),
    bullet('Monitoring int\u00e9gr\u00e9 (stats par source, queue depth, Brier trends)'),
    bullet('Graceful shutdown avec flush des queues'),
  ];
}

// ─── Assemble Document ───────────────────────────────────────────
async function generateDocument() {
  const doc = new Document({
    creator: 'Pulse World',
    title: 'Pulse World \u2014 Pr\u00e9sentation Technique',
    description: 'Document de pr\u00e9sentation de la plateforme Pulse World',
    styles: {
      default: {
        document: {
          run: { font: 'Calibri', size: 21, color: DARK },
        },
      },
    },
    numbering: {
      config: [{
        reference: 'default-bullet',
        levels: [
          { level: 0, format: NumberFormat.BULLET, text: '\u2022', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 360, hanging: 180 } } } },
          { level: 1, format: NumberFormat.BULLET, text: '\u25e6', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 720, hanging: 180 } } } },
          { level: 2, format: NumberFormat.BULLET, text: '\u25aa', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 1080, hanging: 180 } } } },
        ],
      }],
    },
    sections: [{
      properties: {
        page: {
          margin: { top: 1000, right: 1000, bottom: 1000, left: 1000 },
        },
      },
      headers: {
        default: new Header({
          children: [new Paragraph({
            children: [
              new TextRun({ text: 'PULSE ', size: 16, bold: true, color: DARK, font: 'Calibri' }),
              new TextRun({ text: 'WORLD', size: 16, bold: true, color: BLUE, font: 'Calibri' }),
              new TextRun({ text: '  \u2014  Document technique', size: 16, color: GRAY, font: 'Calibri' }),
            ],
            alignment: AlignmentType.RIGHT,
          })],
        }),
      },
      footers: {
        default: new Footer({
          children: [new Paragraph({
            children: [
              new TextRun({ text: 'Page ', size: 16, color: GRAY, font: 'Calibri' }),
              new TextRun({ children: [PageNumber.CURRENT], size: 16, color: GRAY, font: 'Calibri' }),
              new TextRun({ text: ' / ', size: 16, color: GRAY, font: 'Calibri' }),
              new TextRun({ children: [PageNumber.TOTAL_PAGES], size: 16, color: GRAY, font: 'Calibri' }),
            ],
            alignment: AlignmentType.CENTER,
          })],
        }),
      },
      children: [
        ...buildCoverPage(),
        ...buildSection1(),
        ...buildSection2(),
        ...buildSection3(),
        ...buildSection4(),
        ...buildSection5(),
        ...buildSection6(),
        ...buildSection7(),
        ...buildSection8(),
        ...buildSection9(),
        ...buildSection10(),
        ...buildSection11(),
      ],
    }],
  });

  const outputPath = path.join(__dirname, '..', 'exports', 'PulseWorld-Presentation.docx');
  const buffer = await Packer.toBuffer(doc);
  fs.writeFileSync(outputPath, buffer);
  console.log(`Document generated: ${outputPath}`);
  console.log(`Size: ${(buffer.length / 1024).toFixed(1)} KB`);
}

generateDocument().catch(err => {
  console.error('Error generating document:', err);
  process.exit(1);
});
