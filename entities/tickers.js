// ─── Entity → Financial Ticker Mapping ─────────────────────────────
// Maps entity IDs to their relevant financial instruments.
// primary: the company's stock (null for political leaders / central bankers)
// secondary: related instruments (currencies, bonds, commodities)
// indices: country/sector indices impacted when this entity is in the news

const ENTITY_TICKERS = {
  // ═══ TECH LEADERS ═══════════════════════════════════════════════════
  'elon-musk':        { primary: 'TSLA', secondary: ['BTC-USD'],           indices: ['^IXIC'] },
  'mark-zuckerberg':  { primary: 'META', secondary: [],                    indices: ['^IXIC'] },
  'tim-cook':         { primary: 'AAPL', secondary: [],                    indices: ['^IXIC'] },
  'satya-nadella':    { primary: 'MSFT', secondary: [],                    indices: ['^IXIC'] },
  'sam-altman':       { primary: 'MSFT', secondary: [],                    indices: ['^IXIC'] },
  'jeff-bezos':       { primary: 'AMZN', secondary: [],                    indices: ['^IXIC'] },
  'sundar-pichai':    { primary: 'GOOGL', secondary: [],                   indices: ['^IXIC'] },
  'jensen-huang':     { primary: 'NVDA', secondary: ['AMD', 'AVGO'],      indices: ['^IXIC'] },
  'dario-amodei':     { primary: 'GOOGL', secondary: [],                   indices: ['^IXIC'] },
  'lisa-su':          { primary: 'AMD', secondary: ['NVDA'],               indices: ['^IXIC'] },
  'andy-jassy':       { primary: 'AMZN', secondary: [],                    indices: ['^IXIC'] },
  'lee-jae-yong':     { primary: '005930.KS', secondary: [],               indices: ['^KS11'] },
  'morris-chang':     { primary: 'TSM', secondary: ['NVDA', 'AAPL'],      indices: ['^IXIC'] },
  'jack-ma':          { primary: 'BABA', secondary: ['9988.HK'],          indices: ['^HSI'] },
  'pony-ma':          { primary: '0700.HK', secondary: ['TCEHY'],         indices: ['^HSI'] },
  'ren-zhengfei':     { primary: null, secondary: ['AAPL', 'QCOM'],       indices: ['000001.SS'] },
  'robin-li':         { primary: 'BIDU', secondary: [],                    indices: ['^HSI'] },
  'lei-jun':          { primary: '1810.HK', secondary: [],                 indices: ['^HSI'] },
  'kenichiro-yoshida':{ primary: 'SONY', secondary: [],                    indices: ['^N225'] },
  'masayoshi-son':    { primary: '9984.T', secondary: [],                  indices: ['^N225'] },
  'demis-hassabis':   { primary: 'GOOGL', secondary: [],                   indices: ['^IXIC'] },
  'daniel-ek':        { primary: 'SPOT', secondary: [],                    indices: ['^IXIC'] },
  'evan-spiegel':     { primary: 'SNAP', secondary: [],                    indices: ['^IXIC'] },
  'reed-hastings':    { primary: 'NFLX', secondary: [],                    indices: ['^IXIC'] },
  'brian-chesky':     { primary: 'ABNB', secondary: [],                    indices: ['^IXIC'] },
  'arvind-krishna':   { primary: 'IBM', secondary: [],                     indices: ['^IXIC'] },
  'changpeng-zhao':   { primary: null, secondary: ['BTC-USD', 'ETH-USD', 'BNB-USD'], indices: [] },
  'doug-mcmillon':    { primary: 'WMT', secondary: [],                    indices: ['^DJI'] },

  // ═══ FINANCE LEADERS ═══════════════════════════════════════════════
  'jerome-powell':    { primary: null, secondary: ['^GSPC', '^DJI', '^IXIC', '^TNX'], indices: ['^GSPC'] },
  'christine-lagarde':{ primary: null, secondary: ['EURUSD=X', '^STOXX50E'], indices: ['^STOXX50E'] },
  'jamie-dimon':      { primary: 'JPM', secondary: [],                    indices: ['^DJI'] },
  'larry-fink':       { primary: 'BLK', secondary: [],                    indices: ['^GSPC'] },
  'warren-buffett':   { primary: 'BRK-B', secondary: [],                  indices: ['^GSPC'] },
  'ray-dalio':        { primary: null, secondary: ['GLD', '^GSPC'],       indices: ['^GSPC'] },
  'david-solomon':    { primary: 'GS', secondary: [],                     indices: ['^DJI'] },
  'jane-fraser':      { primary: 'C', secondary: [],                      indices: ['^DJI'] },
  'brian-moynihan':   { primary: 'BAC', secondary: [],                    indices: ['^DJI'] },
  'kazuo-ueda':       { primary: null, secondary: ['JPY=X', '^N225'],     indices: ['^N225'] },
  'andrew-bailey':    { primary: null, secondary: ['GBPUSD=X', '^FTSE'], indices: ['^FTSE'] },
  'kristalina-georgieva': { primary: null, secondary: ['^GSPC', 'EURUSD=X'], indices: [] },
  'ajay-banga':       { primary: null, secondary: [],                      indices: [] },
  'mukesh-ambani':    { primary: 'RELIANCE.NS', secondary: [],            indices: ['^NSEI'] },
  'gautam-adani':     { primary: 'ADANIENT.NS', secondary: [],            indices: ['^NSEI'] },
  'pan-gongsheng':    { primary: null, secondary: ['CNY=X', '000001.SS'], indices: ['000001.SS'] },
  'elvira-nabiullina':{ primary: null, secondary: ['RUBUSD=X'],           indices: [] },
  'bernard-arnault':  { primary: 'MC.PA', secondary: [],                  indices: ['^FCHI'] },
  'patrick-pouyanne': { primary: 'TTE.PA', secondary: ['CL=F'],          indices: ['^FCHI'] },
  'haruhiko-kuroda':  { primary: null, secondary: ['JPY=X'],              indices: ['^N225'] },

  // ═══ ENERGY / COMMODITIES ═════════════════════════════════════════
  'amin-nasser':      { primary: null, secondary: ['CL=F', '2222.SR'],   indices: [] },
  'wael-sawan':       { primary: 'SHEL', secondary: ['CL=F'],            indices: ['^FTSE'] },
  'darren-woods':     { primary: 'XOM', secondary: ['CL=F'],             indices: ['^GSPC'] },
  'haitham-al-ghais': { primary: null, secondary: ['CL=F', 'BZ=F'],     indices: [] },
  'akio-toyoda':      { primary: 'TM', secondary: ['7203.T'],            indices: ['^N225'] },

  // ═══ POLITICAL LEADERS ═════════════════════════════════════════════
  'donald-trump':      { primary: null, secondary: ['^GSPC', '^DJI', 'DX-Y.NYB'], indices: ['^GSPC'] },
  'emmanuel-macron':   { primary: null, secondary: ['^FCHI', 'EURUSD=X'],  indices: ['^FCHI'] },
  'xi-jinping':        { primary: null, secondary: ['000001.SS', '^HSI', 'CNY=X'], indices: ['000001.SS'] },
  'vladimir-putin':    { primary: null, secondary: ['RUBUSD=X', 'CL=F', 'NG=F'], indices: [] },
  'narendra-modi':     { primary: null, secondary: ['^NSEI', 'INR=X'],    indices: ['^NSEI'] },
  'mohammed-bin-salman':{ primary: null, secondary: ['CL=F', '2222.SR'],  indices: [] },
  'benjamin-netanyahu':{ primary: null, secondary: ['CL=F', 'GLD'],       indices: [] },
  'ali-khamenei':      { primary: null, secondary: ['CL=F', 'GLD'],       indices: [] },
  'volodymyr-zelensky':{ primary: null, secondary: ['CL=F', 'NG=F', 'ZW=F'], indices: [] },
  'kim-jong-un':       { primary: null, secondary: ['^KS11', 'JPY=X'],    indices: ['^KS11'] },
  'recep-erdogan':     { primary: null, secondary: ['TRY=X', '^XU100'],   indices: [] },
  'javier-milei':      { primary: null, secondary: ['ARS=X', 'BTC-USD'],  indices: [] },
  'lula-da-silva':     { primary: null, secondary: ['BRL=X', '^BVSP'],    indices: ['^BVSP'] },
  'claudia-sheinbaum': { primary: null, secondary: ['MXN=X', '^MXX'],     indices: ['^MXX'] },
  'keir-starmer':      { primary: null, secondary: ['GBPUSD=X', '^FTSE'], indices: ['^FTSE'] },
  'giorgia-meloni':    { primary: null, secondary: ['EURUSD=X'],           indices: [] },
  'friedrich-merz':    { primary: null, secondary: ['EURUSD=X', '^GDAXI'], indices: ['^GDAXI'] },
  'janet-yellen':      { primary: null, secondary: ['^TNX', '^GSPC'],     indices: ['^GSPC'] },
};

// ─── Base Global Watchlist ──────────────────────────────────────────

const BASE_INDICES = [
  '^GSPC', '^DJI', '^IXIC',          // US
  '^FTSE',                             // UK
  '^FCHI', '^GDAXI', '^STOXX50E',     // Europe
  '^N225',                             // Japan
  '^HSI', '000001.SS',                 // China
  '^KS11',                             // South Korea
  '^NSEI',                             // India
  '^BVSP',                             // Brazil
  '^MXX'                               // Mexico
];

const BASE_CURRENCIES = [
  'EURUSD=X', 'GBPUSD=X', 'JPY=X', 'CNY=X', 'RUBUSD=X', 'DX-Y.NYB'
];

const BASE_COMMODITIES = [
  'CL=F', 'BZ=F', 'GC=F', 'NG=F', 'ZW=F'
];

const BASE_SENTIMENT = [
  '^VIX', '^TNX'
];

const CRYPTO_COINS = ['bitcoin', 'ethereum', 'binancecoin'];

// Readable names for tickers (for UI display)
const TICKER_NAMES = {
  '^GSPC': 'S&P 500', '^DJI': 'Dow Jones', '^IXIC': 'NASDAQ',
  '^FTSE': 'FTSE 100', '^FCHI': 'CAC 40', '^GDAXI': 'DAX',
  '^STOXX50E': 'Euro Stoxx 50', '^N225': 'Nikkei 225',
  '^HSI': 'Hang Seng', '000001.SS': 'Shanghai Composite',
  '^KS11': 'KOSPI', '^NSEI': 'Nifty 50',
  '^BVSP': 'Bovespa', '^MXX': 'IPC Mexico',
  '^VIX': 'VIX', '^TNX': 'US 10Y Yield',
  'EURUSD=X': 'EUR/USD', 'GBPUSD=X': 'GBP/USD',
  'JPY=X': 'USD/JPY', 'CNY=X': 'USD/CNY',
  'RUBUSD=X': 'RUB/USD', 'DX-Y.NYB': 'Dollar Index',
  'CL=F': 'WTI Crude', 'BZ=F': 'Brent Crude',
  'GC=F': 'Gold', 'NG=F': 'Natural Gas', 'ZW=F': 'Wheat',
  'BTC-USD': 'Bitcoin', 'ETH-USD': 'Ethereum', 'BNB-USD': 'BNB',
  'TSLA': 'Tesla', 'AAPL': 'Apple', 'MSFT': 'Microsoft',
  'GOOGL': 'Alphabet', 'AMZN': 'Amazon', 'META': 'Meta',
  'NVDA': 'NVIDIA', 'AMD': 'AMD', 'AVGO': 'Broadcom',
  'JPM': 'JPMorgan', 'GS': 'Goldman Sachs', 'BLK': 'BlackRock',
  'BRK-B': 'Berkshire', 'BAC': 'Bank of America', 'C': 'Citigroup',
  'XOM': 'ExxonMobil', 'SHEL': 'Shell', 'TTE.PA': 'TotalEnergies',
  'MC.PA': 'LVMH', 'WMT': 'Walmart',
  'BABA': 'Alibaba', 'TSM': 'TSMC', 'SONY': 'Sony',
  'TM': 'Toyota', 'NFLX': 'Netflix', 'ABNB': 'Airbnb',
  'SPOT': 'Spotify', 'SNAP': 'Snap', 'IBM': 'IBM',
  'BIDU': 'Baidu', 'RELIANCE.NS': 'Reliance',
  // Phase 2A-stab additions
  '005930.KS': 'Samsung', '0700.HK': 'Tencent', '1810.HK': 'Xiaomi',
  '2222.SR': 'Aramco', '7203.T': 'Toyota Motor', '9984.T': 'SoftBank',
  '9988.HK': 'Alibaba HK', 'ADANIENT.NS': 'Adani Enterprises',
  'TCEHY': 'Tencent ADR', 'QCOM': 'Qualcomm', 'GLD': 'Gold ETF',
  'TRY=X': 'USD/TRY', 'ARS=X': 'USD/ARS', 'BRL=X': 'USD/BRL',
  'MXN=X': 'USD/MXN', 'INR=X': 'USD/INR', '^XU100': 'BIST 100',
};

// ─── Reverse lookup cache ───────────────────────────────────────────
let _reverseMap = null;

function _buildReverseMap() {
  if (_reverseMap) return _reverseMap;
  _reverseMap = new Map();

  for (const [entityId, mapping] of Object.entries(ENTITY_TICKERS)) {
    const allTickers = [
      mapping.primary,
      ...mapping.secondary,
      ...mapping.indices
    ].filter(Boolean);

    for (const ticker of allTickers) {
      if (!_reverseMap.has(ticker)) _reverseMap.set(ticker, []);
      if (!_reverseMap.get(ticker).includes(entityId)) {
        _reverseMap.get(ticker).push(entityId);
      }
    }
  }

  return _reverseMap;
}

// ─── Exported Functions ─────────────────────────────────────────────

function buildWatchlist() {
  const yahooSet = new Set();

  // Add all base instruments
  for (const t of BASE_INDICES) yahooSet.add(t);
  for (const t of BASE_CURRENCIES) yahooSet.add(t);
  for (const t of BASE_COMMODITIES) yahooSet.add(t);
  for (const t of BASE_SENTIMENT) yahooSet.add(t);

  // Add all entity-linked tickers
  for (const mapping of Object.values(ENTITY_TICKERS)) {
    if (mapping.primary) yahooSet.add(mapping.primary);
    for (const t of mapping.secondary) yahooSet.add(t);
    for (const t of mapping.indices) yahooSet.add(t);
  }

  return {
    yahooTickers: [...yahooSet],
    cryptoCoins: [...CRYPTO_COINS]
  };
}

function getTickersForEntity(entityId) {
  return ENTITY_TICKERS[entityId] || null;
}

function getEntitiesForTicker(ticker) {
  const reverseMap = _buildReverseMap();
  return reverseMap.get(ticker) || [];
}

function getTickerName(ticker) {
  return TICKER_NAMES[ticker] || ticker;
}

module.exports = {
  ENTITY_TICKERS,
  BASE_INDICES,
  BASE_CURRENCIES,
  BASE_COMMODITIES,
  BASE_SENTIMENT,
  CRYPTO_COINS,
  TICKER_NAMES,
  buildWatchlist,
  getTickersForEntity,
  getEntitiesForTicker,
  getTickerName
};
