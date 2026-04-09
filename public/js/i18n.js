(function() {
  'use strict';

  var TRANSLATIONS = {
    fr: {
      // Navigation
      'nav.dashboard': 'Tableau de bord',
      'nav.map': 'Carte',
      'nav.markets': 'March\u00e9s',
      'nav.summaries': 'R\u00e9sum\u00e9s',
      'nav.categories': 'Cat\u00e9gories',
      'nav.oracle': 'Oracle',
      'nav.search': 'Rechercher...',

      // Dashboard header
      'header.subtitle': 'Surveillance mondiale en temps r\u00e9el',
      'header.updated': 'Mis \u00e0 jour :',
      'header.live': 'LIVE',

      // Stats
      'stat.total': 'Total \u00e9v\u00e9nements',
      'stat.today': "Aujourd'hui",
      'stat.24h': 'Derni\u00e8res 24h',
      'stat.entities': 'Entit\u00e9s suivies',
      'stat.sources': 'Sources actives',

      // Filters
      'filter.all_sources': 'Toutes sources',
      'filter.all_categories': 'Toutes cat\u00e9gories',
      'filter.all_regions': 'Toutes r\u00e9gions',
      'filter.search': 'Rechercher des \u00e9v\u00e9nements...',
      'filter.impact': 'Impact :',
      'filter.all': 'Tout',
      'filter.category.politics': 'Politique',
      'filter.category.tech': 'Tech',
      'filter.category.finance': 'Finance',
      'filter.category.military': 'D\u00e9fense',
      'filter.category.organization': 'Organisations',
      'filter.region.north_america': 'Am\u00e9rique du Nord',
      'filter.region.europe': 'Europe',
      'filter.region.asia': 'Asie',
      'filter.region.middle_east': 'Moyen-Orient',
      'filter.region.latin_america': 'Am\u00e9rique latine',
      'filter.region.africa': 'Afrique',

      // Sections - Dashboard
      'section.major_events': '\u00c9v\u00e9nements majeurs',
      'section.feed': "Fil d'actualit\u00e9s",
      'section.feed_subtitle': 'Flux en temps r\u00e9el des \u00e9v\u00e9nements mondiaux, tri\u00e9s par r\u00e9cence',
      'section.trending': 'Entit\u00e9s en tendance (24h)',
      'section.trending_subtitle': 'Personnes et organisations les plus mentionn\u00e9es',
      'section.sources': '\u00c9tat des sources',
      'section.sources_subtitle': 'Connexion et activit\u00e9 des flux de donn\u00e9es',
      'section.ai': 'Analyse IA',
      'section.ai_subtitle': 'Moteur d\'analyse automatique des \u00e9v\u00e9nements',
      'section.world_summary': 'R\u00e9sum\u00e9 mondial IA',
      'section.world_summary_subtitle': 'Synth\u00e8se IA des faits marquants',
      'section.oracle_widget': 'Oracle Engine',
      'section.oracle_widget_subtitle': 'Pr\u00e9dictions actives du moteur',
      'section.calendar': 'Prochains \u00e9v\u00e9nements',
      'section.calendar_subtitle': 'Earnings et \u00e9v\u00e9nements programm\u00e9s',

      // Ticker
      'ticker.title': 'March\u00e9s',
      'ticker.toggle_hide': '\u25b2 Masquer march\u00e9s',
      'ticker.toggle_show': '\u25bc Afficher march\u00e9s',

      // Feed
      'feed.loading': 'Chargement des \u00e9v\u00e9nements...',
      'feed.empty': 'Aucun \u00e9v\u00e9nement pour le moment. En attente du premier cycle de collecte...',
      'feed.error': '\u00c9chec du chargement des \u00e9v\u00e9nements',
      'feed.load_more': 'Charger plus',
      'feed.new_events': 'nouveaux \u00e9v\u00e9nements',
      'feed.events_count': '\u00e9v\u00e9nements',
      'feed.why_it_matters': 'Pourquoi c\'est important',

      // Sidebar
      'sidebar.no_trending': 'Aucune entit\u00e9 tendance pour le moment',
      'sidebar.not_started': 'Non d\u00e9marr\u00e9',
      'sidebar.new_today': 'nouveaux aujourd\'hui',
      'sidebar.generated': 'G\u00e9n\u00e9r\u00e9',
      'sidebar.active_predictions': 'pr\u00e9dictions actives',
      'sidebar.view_oracle': 'Voir l\'Oracle \u2192',
      'sidebar.view_calendar': 'Voir le calendrier \u2192',
      'sidebar.ollama_online': 'Ollama En ligne',
      'sidebar.ollama_offline': 'Ollama Hors ligne',
      'sidebar.model': 'Mod\u00e8le',
      'sidebar.queue': 'File d\'attente',
      'sidebar.analyzed_hour': 'Analys\u00e9s/heure',
      'sidebar.avg_time': 'Temps moyen',
      'sidebar.total_analyzed': 'Total analys\u00e9s',

      // Oracle page
      'oracle.title': 'ORACLE ENGINE',
      'oracle.subtitle': 'Moteur de pr\u00e9diction g\u00e9opolitique & march\u00e9s',
      'oracle.tab.tree': 'Vue Arbre',
      'oracle.tab.timeline': 'Timeline',
      'oracle.tab.signals': 'Signaux',
      'oracle.tab.calendar': 'Calendrier',
      'oracle.tab.calibration': 'Calibration',
      'oracle.tab.reports': 'Rapports',
      'oracle.tab.polymarket': 'Polymarket',
      'oracle.tab.trends': 'Tendances',
      'oracle.tab.new': '+ Nouvelle',
      'oracle.pending': 'Pending',
      'oracle.brier': 'Brier',
      'oracle.status.pending': 'En cours',
      'oracle.status.confirmed': 'Confirm\u00e9e',
      'oracle.status.infirmed': 'Infirm\u00e9e',
      'oracle.status.expired': 'Expir\u00e9e',
      'oracle.filter.all_types': 'Tous types',
      'oracle.sort.creation': 'Date cr\u00e9ation',
      'oracle.sort.probability': 'Probabilit\u00e9',
      'oracle.sort.expiration': 'Expiration',
      'oracle.days_remaining': 'j restants',
      'oracle.calibration.total': 'Total',
      'oracle.calibration.in_progress': 'en cours',
      'oracle.calibration.confirmation_rate': 'Taux confirmation',
      'oracle.calibration.expiration_rate': 'Taux expiration',
      'oracle.calibration.active': 'Actives',
      'oracle.calibration.global_brier': 'Score Brier global',
      'oracle.calibration.on_resolved': 'sur',
      'oracle.calibration.resolved': 'pr\u00e9dictions r\u00e9solues',
      'oracle.calibration.chart_title': 'Calibration (pr\u00e9dite vs. r\u00e9elle)',
      'oracle.calibration.by_type': 'Par type',
      'oracle.calibration.by_depth': 'Par profondeur',
      'oracle.calibration.no_data': 'Pas encore de donn\u00e9es',
      'oracle.calibration.brier_trend': 'Tendance Brier (30j)',
      'oracle.signals.all': 'Tous',
      'oracle.signals.latest': 'derniers',
      'oracle.reports.error_dashboard': 'Tableau de bord des erreurs',
      'oracle.reports.no_errors': 'Aucune erreur enregistr\u00e9e \u2014 l\'Oracle fonctionne normalement',
      'oracle.reports.lessons': 'Le\u00e7ons extraites',
      'oracle.reports.no_lessons': 'Les le\u00e7ons appara\u00eetront apr\u00e8s la r\u00e9solution de pr\u00e9dictions',
      'oracle.reports.adjustments': 'Historique ajustements',
      'oracle.reports.no_adjustments': 'Aucun ajustement',
      'oracle.reports.thresholds': 'Seuils actifs (oracle_config)',
      'oracle.reports.reset_all': 'R\u00e9initialiser tout',
      'oracle.reports.col_key': 'Cl\u00e9',
      'oracle.reports.col_default': 'D\u00e9faut',
      'oracle.reports.col_current': 'Actuel',
      'oracle.reports.col_by': 'Par',
      'oracle.polymarket.title': 'Oracle vs March\u00e9s Pr\u00e9dictifs',
      'oracle.polymarket.subtitle': 'Comparaison entre les probabilit\u00e9s de l\'Oracle et les prix Polymarket. Un \u00e9cart > 25% signale une divergence significative.',
      'oracle.polymarket.no_match': 'Aucune correspondance Oracle/Polymarket trouv\u00e9e. Les march\u00e9s seront compar\u00e9s quand les entit\u00e9s correspondent.',
      'oracle.polymarket.all_markets': 'Tous les march\u00e9s actifs',
      'oracle.trends.title': 'D\u00e9tection de Tendances',
      'oracle.calibration.no_data_detailed': 'Les statistiques appara\u00eetront apr\u00e8s la r\u00e9solution d\'au moins 5 pr\u00e9dictions',

      // Tooltips
      'tip.stat_total': 'Nombre total d\'\u00e9v\u00e9nements collect\u00e9s depuis le lancement du syst\u00e8me. Comprend tous les articles de toutes les sources.',
      'tip.stat_today': '\u00c9v\u00e9nements d\u00e9tect\u00e9s depuis minuit (heure locale). Ce compteur se r\u00e9initialise chaque jour.',
      'tip.stat_24h': '\u00c9v\u00e9nements sur une fen\u00eatre glissante de 24 heures. Donne une vue de l\'activit\u00e9 r\u00e9cente ind\u00e9pendamment de l\'heure.',
      'tip.stat_entities': 'Personnes, organisations et lieux automatiquement d\u00e9tect\u00e9s et suivis dans les articles. Un algorithme NLP extrait les entit\u00e9s nomm\u00e9es.',
      'tip.stat_sources': 'Nombre de flux de donn\u00e9es actifs. Format : X/Y = actifs/total.<br><br><b>Sources :</b> RSS (flux d\'actualit\u00e9s), GDELT (base de donn\u00e9es d\'\u00e9v\u00e9nements mondiaux), Reddit, Wikipedia (modifications r\u00e9centes), HackerNews.',
      'tip.impact_filter': 'Score d\'impact IA de 0 \u00e0 100, calcul\u00e9 par Ollama :<br><br>\u2022 <b>80+</b> = Critique (conflits majeurs, crises)\u2022 <b>60-79</b> = \u00c9lev\u00e9 (d\u00e9cisions politiques, march\u00e9s)<br>\u2022 <b>40-59</b> = Moyen (actualit\u00e9 notable)<br>\u2022 <b>&lt;40</b> = Faible (actualit\u00e9 courante)<br><br>Filtrez pour ne voir que les \u00e9v\u00e9nements importants.',
      'tip.ticker_bar': 'Cours boursiers en temps r\u00e9el.<br><br>\u2022 <span style="color:#10b981">Vert</span> = hausse depuis l\'ouverture<br>\u2022 <span style="color:#ef4444">Rouge</span> = baisse depuis l\'ouverture<br><br>Indices, devises, mati\u00e8res premi\u00e8res et crypto mis \u00e0 jour toutes les minutes.',
      'tip.trending_entities': 'Top 15 des entit\u00e9s (personnes, organisations, lieux) les plus mentionn\u00e9es dans les articles des 24 derni\u00e8res heures.<br><br>Le chiffre indique le nombre d\'articles mentionnant cette entit\u00e9.',
      'tip.source_status': 'Statut de connexion et activit\u00e9 de chaque flux de donn\u00e9es :<br><br>\u2022 <span style="color:#10b981">\u25cf</span> Actif : collecte en cours<br>\u2022 <span style="color:#ef4444">\u25cf</span> Erreur : probl\u00e8me de connexion<br>\u2022 <span style="color:#64748b">\u25cf</span> Inactif : en attente du prochain cycle',
      'tip.ai_analysis': 'Ollama (IA locale) analyse chaque article automatiquement :<br><br>\u2022 <b>Score d\'impact</b> : importance de 0 \u00e0 100<br>\u2022 <b>Sentiment</b> : positif/n\u00e9gatif/neutre<br>\u2022 <b>R\u00e9sum\u00e9</b> : synth\u00e8se en fran\u00e7ais<br>\u2022 <b>File d\'attente</b> : articles en attente d\'analyse<br><br>HIGH = priorit\u00e9 haute, MED = priorit\u00e9 moyenne.',
      'tip.world_summary': 'Synth\u00e8se automatique des \u00e9v\u00e9nements majeurs g\u00e9n\u00e9r\u00e9e par l\'IA (Ollama). Mise \u00e0 jour toutes les 30 minutes.<br><br>Les num\u00e9ros entre parenth\u00e8ses r\u00e9f\u00e9rencent les \u00e9v\u00e9nements sources.',
      'tip.oracle_widget': 'Les 5 pr\u00e9dictions les plus probables du moteur Oracle.<br><br>\u2022 Le pourcentage indique la probabilit\u00e9 estim\u00e9e<br>\u2022 <span style="color:#10b981">Vert</span> = haute probabilit\u00e9 (&gt;70%)<br>\u2022 <span style="color:#f59e0b">Orange</span> = moyenne (40-70%)<br>\u2022 <span style="color:#ef4444">Rouge</span> = faible (&lt;40%)',
      'tip.calendar_widget': 'Earnings reports (r\u00e9sultats financiers) et \u00e9v\u00e9nements \u00e9conomiques programm\u00e9s dans les prochains jours.<br><br>\u2022 \u2605\u2605\u2605 = importance haute<br>\u2022 \u2605\u2605 = importance moyenne',
      'tip.brier_score': 'Le <b>Score de Brier</b> mesure la pr\u00e9cision des pr\u00e9dictions :<br><br>\u2022 <b>0.000</b> = parfait (toutes les pr\u00e9dictions correctes)<br>\u2022 <b>1.000</b> = tout faux<br><br>\u2022 <span style="color:#10b981">&lt; 0.15</span> = Excellent<br>\u2022 <span style="color:#f59e0b">&lt; 0.30</span> = Correct<br>\u2022 <span style="color:#ef4444">&ge; 0.30</span> = \u00c0 am\u00e9liorer<br><br>Calcul\u00e9 sur les pr\u00e9dictions r\u00e9solues uniquement.',
      'tip.oracle_pending': 'Nombre de pr\u00e9dictions g\u00e9n\u00e9r\u00e9es par l\'Oracle qui sont encore en cours (non r\u00e9solues). Elles seront automatiquement confirm\u00e9es, infirm\u00e9es ou expir\u00e9es.',
      'tip.oracle_depth': 'Niveau de profondeur de la pr\u00e9diction :<br><br>\u2022 <b>D0</b> = Pr\u00e9diction racine (g\u00e9n\u00e9r\u00e9e directement)<br>\u2022 <b>D1</b> = Sous-pr\u00e9diction de niveau 1<br>\u2022 <b>D2</b> = Sous-pr\u00e9diction de niveau 2<br>\u2022 <b>D3</b> = Sous-pr\u00e9diction de niveau 3<br><br>Plus le niveau est profond, plus la pr\u00e9diction est sp\u00e9cifique.',
      'tip.oracle_probability': 'Estimation IA de la probabilit\u00e9 que l\'\u00e9v\u00e9nement se produise :<br><br>\u2022 Barre <span style="color:#10b981">verte</span> = probabilit\u00e9 &gt; 50%<br>\u2022 Barre <span style="color:#ef4444">rouge</span> = probabilit\u00e9 &lt; 50%<br><br>La probabilit\u00e9 est ajust\u00e9e automatiquement en fonction des signaux re\u00e7us.',
      'tip.signal_type': 'Types de signaux d\u00e9tect\u00e9s par l\'Oracle :<br><br>\u2022 <b>Corr\u00e9lation</b> : Lien d\u00e9tect\u00e9 entre un \u00e9v\u00e9nement et un mouvement de march\u00e9<br>\u2022 <b>macro_alert</b> : Alerte sur indicateurs macro\u00e9conomiques (FRED)<br>\u2022 <b>Convergence</b> : Plusieurs sources couvrent le m\u00eame sujet<br>\u2022 <b>M\u00e9dia</b> : Escalade m\u00e9diatique d\u00e9tect\u00e9e<br>\u2022 <b>Wiki</b> : Pic d\'\u00e9ditions Wikip\u00e9dia<br>\u2022 <b>Peur/Avidit\u00e9</b> : Indice Fear & Greed extr\u00eame',
      'tip.signal_weight': 'Poids (w) du signal dans le calcul de probabilit\u00e9 :<br><br>\u2022 <b>w=1.0</b> = Influence maximale<br>\u2022 <b>w=0.5</b> = Influence moyenne<br>\u2022 <b>w=0.1</b> = Influence faible<br><br>Le poids d\u00e9termine combien ce signal affecte la probabilit\u00e9 de la pr\u00e9diction.',
      'tip.calibration_chart': 'Graphique de calibration :<br><br>L\'axe X = probabilit\u00e9 pr\u00e9dite par l\'Oracle<br>L\'axe Y = taux r\u00e9el de r\u00e9alisation<br><br>Si les points suivent la diagonale, l\'Oracle est <b>bien calibr\u00e9</b>. Un point au-dessus de la diagonale signifie sous-estimation, en dessous = surestimation.',
      'tip.oracle_config': 'Param\u00e8tres de sensibilit\u00e9 des d\u00e9tecteurs de l\'Oracle.<br><br>\u2022 <b>D\u00e9faut</b> = valeur initiale optimale<br>\u2022 <b>Actuel</b> = valeur en cours (peut \u00eatre ajust\u00e9e par l\'auto-tuner)<br>\u2022 <b>Par</b> = qui a modifi\u00e9 (system = auto, manual_reset = vous)<br><br>\u26a0\ufe0f Modifier avec pr\u00e9caution.',
      'tip.polymarket_compare': 'Compare les probabilit\u00e9s de l\'Oracle avec les prix des march\u00e9s pr\u00e9dictifs (Polymarket).<br><br>Un <b>\u00e9cart &gt; 25%</b> signale une divergence significative : soit l\'Oracle sait quelque chose que le march\u00e9 ignore, soit l\'Oracle se trompe.<br><br>Le volume ($) indique la liquidit\u00e9 du march\u00e9.'
    },
    en: {
      // Navigation
      'nav.dashboard': 'Dashboard',
      'nav.map': 'Map',
      'nav.markets': 'Markets',
      'nav.summaries': 'Summaries',
      'nav.categories': 'Categories',
      'nav.oracle': 'Oracle',
      'nav.search': 'Search...',

      // Dashboard header
      'header.subtitle': 'Real-time global surveillance',
      'header.updated': 'Updated:',
      'header.live': 'LIVE',

      // Stats
      'stat.total': 'Total events',
      'stat.today': 'Today',
      'stat.24h': 'Last 24h',
      'stat.entities': 'Tracked entities',
      'stat.sources': 'Active sources',

      // Filters
      'filter.all_sources': 'All sources',
      'filter.all_categories': 'All categories',
      'filter.all_regions': 'All regions',
      'filter.search': 'Search events...',
      'filter.impact': 'Impact:',
      'filter.all': 'All',
      'filter.category.politics': 'Politics',
      'filter.category.tech': 'Tech',
      'filter.category.finance': 'Finance',
      'filter.category.military': 'Defense',
      'filter.category.organization': 'Organizations',
      'filter.region.north_america': 'North America',
      'filter.region.europe': 'Europe',
      'filter.region.asia': 'Asia',
      'filter.region.middle_east': 'Middle East',
      'filter.region.latin_america': 'Latin America',
      'filter.region.africa': 'Africa',

      // Sections - Dashboard
      'section.major_events': 'Major events',
      'section.feed': 'News feed',
      'section.feed_subtitle': 'Real-time stream of global events, sorted by recency',
      'section.trending': 'Trending entities (24h)',
      'section.trending_subtitle': 'Most mentioned people and organizations',
      'section.sources': 'Source status',
      'section.sources_subtitle': 'Connection and activity of data feeds',
      'section.ai': 'AI Analysis',
      'section.ai_subtitle': 'Automated event analysis engine',
      'section.world_summary': 'AI World Summary',
      'section.world_summary_subtitle': 'AI-generated synthesis of key events',
      'section.oracle_widget': 'Oracle Engine',
      'section.oracle_widget_subtitle': 'Active predictions from the engine',
      'section.calendar': 'Upcoming events',
      'section.calendar_subtitle': 'Earnings and scheduled economic events',

      // Ticker
      'ticker.title': 'Markets',
      'ticker.toggle_hide': '\u25b2 Hide markets',
      'ticker.toggle_show': '\u25bc Show markets',

      // Feed
      'feed.loading': 'Loading events...',
      'feed.empty': 'No events yet. Waiting for first collection cycle...',
      'feed.error': 'Failed to load events',
      'feed.load_more': 'Load more',
      'feed.new_events': 'new events',
      'feed.events_count': 'events',
      'feed.why_it_matters': 'Why it matters',

      // Sidebar
      'sidebar.no_trending': 'No trending entity at the moment',
      'sidebar.not_started': 'Not started',
      'sidebar.new_today': 'new today',
      'sidebar.generated': 'Generated',
      'sidebar.active_predictions': 'active predictions',
      'sidebar.view_oracle': 'View Oracle \u2192',
      'sidebar.view_calendar': 'View calendar \u2192',
      'sidebar.ollama_online': 'Ollama Online',
      'sidebar.ollama_offline': 'Ollama Offline',
      'sidebar.model': 'Model',
      'sidebar.queue': 'Queue',
      'sidebar.analyzed_hour': 'Analyzed/hour',
      'sidebar.avg_time': 'Avg time',
      'sidebar.total_analyzed': 'Total analyzed',

      // Oracle page
      'oracle.title': 'ORACLE ENGINE',
      'oracle.subtitle': 'Geopolitical & market prediction engine',
      'oracle.tab.tree': 'Tree View',
      'oracle.tab.timeline': 'Timeline',
      'oracle.tab.signals': 'Signals',
      'oracle.tab.calendar': 'Calendar',
      'oracle.tab.calibration': 'Calibration',
      'oracle.tab.reports': 'Reports',
      'oracle.tab.polymarket': 'Polymarket',
      'oracle.tab.trends': 'Trends',
      'oracle.tab.new': '+ New',
      'oracle.pending': 'Pending',
      'oracle.brier': 'Brier',
      'oracle.status.pending': 'In progress',
      'oracle.status.confirmed': 'Confirmed',
      'oracle.status.infirmed': 'Infirmed',
      'oracle.status.expired': 'Expired',
      'oracle.filter.all_types': 'All types',
      'oracle.sort.creation': 'Creation date',
      'oracle.sort.probability': 'Probability',
      'oracle.sort.expiration': 'Expiration',
      'oracle.days_remaining': 'd remaining',
      'oracle.calibration.total': 'Total',
      'oracle.calibration.in_progress': 'in progress',
      'oracle.calibration.confirmation_rate': 'Confirmation rate',
      'oracle.calibration.expiration_rate': 'Expiration rate',
      'oracle.calibration.active': 'Active',
      'oracle.calibration.global_brier': 'Global Brier score',
      'oracle.calibration.on_resolved': 'on',
      'oracle.calibration.resolved': 'resolved predictions',
      'oracle.calibration.chart_title': 'Calibration (predicted vs. actual)',
      'oracle.calibration.by_type': 'By type',
      'oracle.calibration.by_depth': 'By depth',
      'oracle.calibration.no_data': 'No data yet',
      'oracle.calibration.brier_trend': 'Brier trend (30d)',
      'oracle.signals.all': 'All',
      'oracle.signals.latest': 'latest',
      'oracle.reports.error_dashboard': 'Error dashboard',
      'oracle.reports.no_errors': 'No errors recorded \u2014 Oracle is running normally',
      'oracle.reports.lessons': 'Extracted lessons',
      'oracle.reports.no_lessons': 'Lessons will appear after predictions are resolved',
      'oracle.reports.adjustments': 'Adjustment history',
      'oracle.reports.no_adjustments': 'No adjustments',
      'oracle.reports.thresholds': 'Active thresholds (oracle_config)',
      'oracle.reports.reset_all': 'Reset all',
      'oracle.reports.col_key': 'Key',
      'oracle.reports.col_default': 'Default',
      'oracle.reports.col_current': 'Current',
      'oracle.reports.col_by': 'By',
      'oracle.polymarket.title': 'Oracle vs Prediction Markets',
      'oracle.polymarket.subtitle': 'Comparison between Oracle probabilities and Polymarket prices. A gap > 25% signals a significant divergence.',
      'oracle.polymarket.no_match': 'No Oracle/Polymarket match found. Markets will be compared when entities match.',
      'oracle.polymarket.all_markets': 'All active markets',
      'oracle.trends.title': 'Trend Detection',
      'oracle.calibration.no_data_detailed': 'Statistics will appear after at least 5 predictions are resolved',

      // Tooltips
      'tip.stat_total': 'Total number of events collected since system launch. Includes all articles from all sources.',
      'tip.stat_today': 'Events detected since midnight (local time). This counter resets every day.',
      'tip.stat_24h': 'Events over a sliding 24-hour window. Gives a view of recent activity regardless of time of day.',
      'tip.stat_entities': 'People, organizations and places automatically detected and tracked in articles. An NLP algorithm extracts named entities.',
      'tip.stat_sources': 'Number of active data feeds. Format: X/Y = active/total.<br><br><b>Sources:</b> RSS (news feeds), GDELT (global events database), Reddit, Wikipedia (recent edits), HackerNews.',
      'tip.impact_filter': 'AI impact score from 0 to 100, calculated by Ollama:<br><br>\u2022 <b>80+</b> = Critical (major conflicts, crises)<br>\u2022 <b>60-79</b> = High (political decisions, markets)<br>\u2022 <b>40-59</b> = Medium (notable news)<br>\u2022 <b>&lt;40</b> = Low (regular news)<br><br>Filter to only see important events.',
      'tip.ticker_bar': 'Real-time stock prices.<br><br>\u2022 <span style="color:#10b981">Green</span> = up since open<br>\u2022 <span style="color:#ef4444">Red</span> = down since open<br><br>Indices, currencies, commodities and crypto updated every minute.',
      'tip.trending_entities': 'Top 15 entities (people, organizations, places) most mentioned in articles over the last 24 hours.<br><br>The number indicates how many articles mention this entity.',
      'tip.source_status': 'Connection status and activity of each data feed:<br><br>\u2022 <span style="color:#10b981">\u25cf</span> Active: collection in progress<br>\u2022 <span style="color:#ef4444">\u25cf</span> Error: connection issue<br>\u2022 <span style="color:#64748b">\u25cf</span> Idle: waiting for next cycle',
      'tip.ai_analysis': 'Ollama (local AI) analyzes each article automatically:<br><br>\u2022 <b>Impact score</b>: importance from 0 to 100<br>\u2022 <b>Sentiment</b>: positive/negative/neutral<br>\u2022 <b>Summary</b>: French synthesis<br>\u2022 <b>Queue</b>: articles waiting for analysis<br><br>HIGH = high priority, MED = medium priority.',
      'tip.world_summary': 'Automatic synthesis of major events generated by AI (Ollama). Updated every 30 minutes.<br><br>Numbers in parentheses reference source events.',
      'tip.oracle_widget': 'The 5 most probable predictions from the Oracle engine.<br><br>\u2022 Percentage indicates estimated probability<br>\u2022 <span style="color:#10b981">Green</span> = high probability (&gt;70%)<br>\u2022 <span style="color:#f59e0b">Orange</span> = medium (40-70%)<br>\u2022 <span style="color:#ef4444">Red</span> = low (&lt;40%)',
      'tip.calendar_widget': 'Earnings reports (financial results) and economic events scheduled in the coming days.<br><br>\u2022 \u2605\u2605\u2605 = high importance<br>\u2022 \u2605\u2605 = medium importance',
      'tip.brier_score': '<b>Brier Score</b> measures prediction accuracy:<br><br>\u2022 <b>0.000</b> = perfect (all predictions correct)<br>\u2022 <b>1.000</b> = all wrong<br><br>\u2022 <span style="color:#10b981">&lt; 0.15</span> = Excellent<br>\u2022 <span style="color:#f59e0b">&lt; 0.30</span> = Decent<br>\u2022 <span style="color:#ef4444">&ge; 0.30</span> = Needs improvement<br><br>Calculated on resolved predictions only.',
      'tip.oracle_pending': 'Number of Oracle-generated predictions that are still in progress (unresolved). They will be automatically confirmed, infirmed or expired.',
      'tip.oracle_depth': 'Prediction depth level:<br><br>\u2022 <b>D0</b> = Root prediction (directly generated)<br>\u2022 <b>D1</b> = Level 1 sub-prediction<br>\u2022 <b>D2</b> = Level 2 sub-prediction<br>\u2022 <b>D3</b> = Level 3 sub-prediction<br><br>Deeper levels are more specific predictions.',
      'tip.oracle_probability': 'AI estimate of the probability that the event will occur:<br><br>\u2022 <span style="color:#10b981">Green</span> bar = probability &gt; 50%<br>\u2022 <span style="color:#ef4444">Red</span> bar = probability &lt; 50%<br><br>Probability is automatically adjusted based on received signals.',
      'tip.signal_type': 'Signal types detected by the Oracle:<br><br>\u2022 <b>Correlation</b>: Link detected between an event and a market movement<br>\u2022 <b>macro_alert</b>: Alert on macroeconomic indicators (FRED)<br>\u2022 <b>Convergence</b>: Multiple sources cover the same topic<br>\u2022 <b>Media</b>: Media escalation detected<br>\u2022 <b>Wiki</b>: Wikipedia edit spike<br>\u2022 <b>Fear/Greed</b>: Extreme Fear & Greed index',
      'tip.signal_weight': 'Signal weight (w) in probability calculation:<br><br>\u2022 <b>w=1.0</b> = Maximum influence<br>\u2022 <b>w=0.5</b> = Medium influence<br>\u2022 <b>w=0.1</b> = Low influence<br><br>The weight determines how much this signal affects the prediction probability.',
      'tip.calibration_chart': 'Calibration chart:<br><br>X axis = probability predicted by Oracle<br>Y axis = actual realization rate<br><br>If points follow the diagonal, the Oracle is <b>well calibrated</b>. A point above the diagonal means underestimation, below = overestimation.',
      'tip.oracle_config': 'Oracle detector sensitivity settings.<br><br>\u2022 <b>Default</b> = initial optimal value<br>\u2022 <b>Current</b> = current value (may be adjusted by auto-tuner)<br>\u2022 <b>By</b> = who modified (system = auto, manual_reset = you)<br><br>\u26a0\ufe0f Modify with caution.',
      'tip.polymarket_compare': 'Compares Oracle probabilities with prediction market prices (Polymarket).<br><br>A <b>gap &gt; 25%</b> signals a significant divergence: either the Oracle knows something the market doesn\'t, or the Oracle is wrong.<br><br>Volume ($) indicates market liquidity.'
    }
  };

  var _currentLang = localStorage.getItem('pw-lang') || 'fr';

  function t(key) {
    var lang = TRANSLATIONS[_currentLang] || TRANSLATIONS.fr;
    return lang[key] || TRANSLATIONS.fr[key] || key;
  }

  function getLang() {
    return _currentLang;
  }

  function setLanguage(lang) {
    if (!TRANSLATIONS[lang]) return;
    _currentLang = lang;
    localStorage.setItem('pw-lang', lang);
    refreshI18n();
    // Re-register explanations with new language
    if (window.PW && window.PW.registerAllExplanations) {
      window.PW.registerAllExplanations();
    }
  }

  function refreshI18n() {
    var elements = document.querySelectorAll('[data-i18n]');
    for (var i = 0; i < elements.length; i++) {
      var el = elements[i];
      var key = el.getAttribute('data-i18n');
      var val = t(key);
      // For inputs use placeholder, for options use textContent
      if (el.tagName === 'INPUT' && el.hasAttribute('placeholder')) {
        el.placeholder = val;
      } else {
        el.textContent = val;
      }
    }
    // Update HTML lang attribute
    document.documentElement.lang = _currentLang === 'fr' ? 'fr' : 'en';
  }

  // Export
  window.PW_I18N = {
    t: t,
    getLang: getLang,
    setLanguage: setLanguage,
    refreshI18n: refreshI18n,
    TRANSLATIONS: TRANSLATIONS
  };

  // Auto-refresh on load if language is not default
  if (_currentLang !== 'fr') {
    // Wait for DOM to be ready before refreshing
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', refreshI18n);
    } else {
      // DOM already ready (script is at end of body or deferred)
      // Use a microtask to allow other scripts to load first
      setTimeout(refreshI18n, 0);
    }
  }
})();
