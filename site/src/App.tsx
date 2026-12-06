import { FormEvent, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Download,
  FileCheck2,
  Github,
  Menu,
  Moon,
  Pause,
  Play,
  Sun,
  X,
} from 'lucide-react';
import { LEGAL_DOCS, LegalDoc, RELEASE_CONFIG } from './legal';

type ThemePref = 'dark' | 'light';
type ModuleCategory = 'all' | 'ai' | 'formats' | 'render';

const MODULES: {
  id: string;
  category: Exclude<ModuleCategory, 'all'>;
  badge?: string;
  signature?: boolean;
  title: string;
  spec: string;
  desc: string;
  meta: string;
}[] = [
  {
    id: 'ai-slice',
    category: 'ai',
    badge: 'Флагман',
    signature: true,
    title: 'Гибридная AI-нарезка + SponsorBlock',
    spec: '20–60 сек',
    desc: 'Gemini AI и анализ звуковых пиков точно подбирают кульминационные сцены под выбранный хронометраж, автоматически вырезая чужие рекламные интеграции.',
    meta: 'Учёт длины мидролл-баннера',
  },
  {
    id: 'blur-mode',
    category: 'formats',
    title: 'Компоновка Blur-Fill 9:16',
    spec: '1080×1920',
    desc: 'Классический вертикальный кадр для подкастов, интервью и стримов: чёткий центр 16:9 на мягко размытом динамическом фоне.',
    meta: 'Безопасные зоны Shorts/Reels',
  },
  {
    id: 'split-mode',
    category: 'formats',
    badge: 'Топ удержания',
    signature: true,
    title: 'Split 60/40 и генератор залипалок',
    spec: '60 / 40%',
    desc: 'Двухэкранный формат с геймплеем снизу. Встроенный процедурный генератор создаёт уникальные 1080×768 фоны прямо в программе.',
    meta: 'Без авторских жалоб',
  },
  {
    id: 'reaction-mode',
    category: 'formats',
    title: 'Reaction 40/60 с луп-реакцией',
    spec: '40 / 60%',
    desc: 'Зацикленная видеореакция в верхней зоне над основным сюжетом — идеально для игровых нарезок, обзоров и комментирования.',
    meta: 'Автоподгон зацикливания',
  },
  {
    id: 'midroll-rules',
    category: 'render',
    badge: 'Партнёрки',
    title: 'Рекламные регламенты и хромакей',
    spec: '10–12 сек',
    desc: 'Жёсткий контроль правил кампаний: вставка мидролл-баннера ровно в окно 10–12с (для роликов от 20с), удаление зелёного фона, плашки и ERID.',
    meta: 'Чек-лист перед экспортом',
  },
  {
    id: 'ffmpeg-publish',
    category: 'render',
    title: 'Последовательный FFmpeg + Автопостинг',
    spec: 'H.264 / OAuth',
    desc: 'Встроенный FFmpeg рендерит очередь по одному клипу без перегрузки ОЗУ. Готовые ролики можно сразу планировать в YouTube, TikTok и Reels.',
    meta: 'Полностью локально на ПК',
  },
];

const GALLERY_ITEMS = [
  {
    src: './img/hero-studio.jpg',
    kicker: 'Рабочее место · 01',
    title: 'Единая станция монтажа с контролем 9:16 и аудиоволн',
    caption: 'Shorts Studio объединяет таймлайн, AI-анализ и вертикальный предпросмотр в одном окне.',
  },
  {
    src: './img/studio-desk.jpg',
    kicker: 'Точность · 02',
    title: 'Выверенный хронометраж без облачных задержек',
    caption: 'Каждый параметр — от шрифта субтитров ASS до тайминга баннера — настраивается локально.',
  },
  {
    src: './img/render-rig.jpg',
    kicker: 'Мощность · 03',
    title: 'Нативный FFmpeg задействует ресурсы вашего ПК',
    caption: 'Рендер в 1080×1920 без сторонних очередей, лимитов экспорта и вотермарок.',
  },
];

function arrayBufferToHex(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
}

let cachedDisplayTransitionSupport: boolean | undefined;
function canTransitionDisplay(): boolean {
  if (cachedDisplayTransitionSupport !== undefined) return cachedDisplayTransitionSupport;
  if (!window.CSS?.supports?.('transition-behavior', 'allow-discrete') || !document.body) {
    return false;
  }
  const probe = document.createElement('div');
  probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
  document.body.appendChild(probe);
  getComputedStyle(probe).display;
  probe.style.display = 'none';
  cachedDisplayTransitionSupport = getComputedStyle(probe).display === 'block';
  probe.remove();
  return cachedDisplayTransitionSupport;
}

function supportsTopLayerExit(): boolean {
  return Boolean(window.CSS?.supports?.('overlay', 'auto')) && canTransitionDisplay();
}

async function closeTopLayer(element: HTMLDialogElement | null) {
  if (!element || !element.open) return;
  if (!supportsTopLayerExit()) {
    element.setAttribute('data-closing', '');
    const animations = element.getAnimations({ subtree: true });
    if (animations.length > 0) {
      await Promise.race([
        Promise.allSettled(animations.map((a) => a.finished)),
        new Promise((r) => setTimeout(r, 400)),
      ]);
    }
    if (!element.hasAttribute('data-closing')) return;
    element.removeAttribute('data-closing');
  }
  element.close();
}

export default function App() {
  const [theme, setTheme] = useState<ThemePref>(() => {
    try {
      const saved = localStorage.getItem('shorts-site-theme');
      return saved === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });
  const [cookieAck, setCookieAck] = useState<boolean>(() => {
    try {
      return localStorage.getItem('shorts-site-cookies') === 'ok';
    } catch {
      return false;
    }
  });

  const [scrolled, setScrolled] = useState(false);
  const [activeNav, setActiveNav] = useState('about');
  const [moduleFilter, setModuleFilter] = useState<ModuleCategory>('all');
  const [motionPaused, setMotionPaused] = useState(false);
  const [toast, setToast] = useState('');

  // Dialog states
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [activeDoc, setActiveDoc] = useState<LegalDoc | null>(null);
  const [lightboxItem, setLightboxItem] = useState<(typeof GALLERY_ITEMS)[number] | null>(null);
  const [teamModalOpen, setTeamModalOpen] = useState(false);

  // Hash verifier
  const [hashState, setHashState] = useState<{
    status: 'idle' | 'computing' | 'match-installer' | 'match-portable' | 'mismatch' | 'error';
    fileName?: string;
    digest?: string;
  }>({ status: 'idle' });
  const [copiedCmd, setCopiedCmd] = useState(false);

  // Team inquiry modal form
  const [seatSize, setSeatSize] = useState('4–10 ПК');
  const [b2bPlan, setB2bPlan] = useState('Agency Pack');
  const [b2bName, setB2bName] = useState('');
  const [b2bContact, setB2bContact] = useState('');
  const [b2bMessage, setB2bMessage] = useState('');
  const [b2bConsent, setB2bConsent] = useState(false);
  const [formNotice, setFormNotice] = useState('');

  const legalModalRef = useRef<HTMLDialogElement | null>(null);
  const lightboxRef = useRef<HTMLDialogElement | null>(null);
  const teamModalRef = useRef<HTMLDialogElement | null>(null);
  const drawerRef = useRef<HTMLDialogElement | null>(null);
  const drawerSheetRef = useRef<HTMLDivElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(''), 2800);
  };

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem('shorts-site-theme', theme);
    } catch {
      // ignore
    }
  }, [theme]);

  useEffect(() => {
    const hash = window.location.hash.replace('#', '') as LegalDoc['id'];
    const found = LEGAL_DOCS.find((d) => d.id === hash);
    if (found) setActiveDoc(found);
  }, []);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 28);
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Section scrollspy
  useEffect(() => {
    if (!('IntersectionObserver' in window)) return;
    const sections = document.querySelectorAll('main section[id]');
    const spy = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const id = entry.target.getAttribute('id');
            if (id) setActiveNav(id);
          }
        }
      },
      { rootMargin: '-38% 0px -45% 0px' },
    );
    sections.forEach((s) => spy.observe(s));
    return () => spy.disconnect();
  }, []);

  // Scroll-reveal fallback only when native scroll-driven view() timeline isn't supported
  useEffect(() => {
    if (
      CSS.supports('(animation-timeline: view()) and (animation-range: entry)') ||
      !window.matchMedia('(prefers-reduced-motion: no-preference)').matches
    ) {
      return;
    }
    const cards = Array.from(document.querySelectorAll<HTMLElement>('.reveal-card'));
    cards.forEach((el) => el.classList.add('reveal-pending'));
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.remove('reveal-pending');
            entry.target.classList.add('reveal-visible');
            observer.unobserve(entry.target);
          }
        }
      },
      { threshold: 0.1 },
    );
    cards.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, []);

  // Sync top-layer dialogs
  const syncDialog = (ref: HTMLDialogElement | null, open: boolean) => {
    if (!ref) return;
    if (open && !ref.open) {
      ref.removeAttribute('data-closing');
      ref.showModal();
    } else if (!open && ref.open) {
      void closeTopLayer(ref);
    }
  };

  useEffect(() => syncDialog(legalModalRef.current, Boolean(activeDoc)), [activeDoc]);
  useEffect(() => syncDialog(lightboxRef.current, Boolean(lightboxItem)), [lightboxItem]);
  useEffect(() => syncDialog(teamModalRef.current, teamModalOpen), [teamModalOpen]);
  useEffect(() => syncDialog(drawerRef.current, drawerOpen), [drawerOpen]);

  const handleVerifyExe = async (file: File | undefined) => {
    if (!file) return;
    setHashState({ status: 'computing', fileName: file.name });
    try {
      const buf = await file.arrayBuffer();
      const digest = arrayBufferToHex(await crypto.subtle.digest('SHA-256', buf));
      if (digest === RELEASE_CONFIG.installerSha256) {
        setHashState({ status: 'match-installer', fileName: file.name, digest });
      } else if (digest === RELEASE_CONFIG.portableSha256) {
        setHashState({ status: 'match-portable', fileName: file.name, digest });
      } else {
        setHashState({ status: 'mismatch', fileName: file.name, digest });
      }
    } catch {
      setHashState({ status: 'error', fileName: file.name });
    }
  };

  const handleCopyCheckCommand = async () => {
    const cmd = `Get-FileHash ".\\${RELEASE_CONFIG.portableFile}" -Algorithm SHA256`;
    await navigator.clipboard.writeText(cmd).catch(() => {});
    setCopiedCmd(true);
    showToast('Команда Get-FileHash скопирована в буфер');
    window.setTimeout(() => setCopiedCmd(false), 2400);
  };

  const handleSubmitTeam = (e: FormEvent) => {
    e.preventDefault();
    if (!b2bName.trim() || !b2bContact.trim()) {
      setFormNotice('Укажите имя и Telegram / email для связи.');
      return;
    }
    if (!b2bConsent) {
      setFormNotice('Отметьте согласие на обработку контактных данных.');
      return;
    }
    const summary = [
      `Заявка Shorts Studio`,
      `Имя: ${b2bName.trim()}`,
      `Формат: ${b2bPlan} (${seatSize})`,
      `Контакт: ${b2bContact.trim()}`,
      `Задача: ${b2bMessage.trim() || 'подключение команды'}`,
    ].join('\n');

    navigator.clipboard?.writeText(summary).catch(() => {});
    setFormNotice('Заявка скопирована в буфер обмена — отправьте её через GitHub или удобный вам канал связи.');
    showToast('Текст заявки скопирован в буфер');
  };

  const ackCookies = () => {
    setCookieAck(true);
    try {
      localStorage.setItem('shorts-site-cookies', 'ok');
    } catch {
      // ignore
    }
  };

  const activeStageCheckIsGithubPages =
    typeof window !== 'undefined' && window.location.hostname.endsWith('github.io');
  const setupHref = activeStageCheckIsGithubPages
    ? RELEASE_CONFIG.setupDownloadUrl
    : './downloads/Shorts.Studio.Setup.1.0.0.exe';
  const portableHref = activeStageCheckIsGithubPages
    ? RELEASE_CONFIG.portableDownloadUrl
    : './downloads/Shorts.Studio.1.0.0.exe';

  const visibleModules =
    moduleFilter === 'all' ? MODULES : MODULES.filter((m) => m.category === moduleFilter);

  return (
    <div className={motionPaused ? 'is-paused' : ''}>
      {/* HEADER */}
      <header className={`site-header ${scrolled ? 'scrolled' : ''}`}>
        <div className="site-container header-inner">
          <a href="#top" className="brand-lockup" aria-label="Shorts Studio — На главную">
            <span className="brand-crest">
              <img src="./icon.svg" alt="" width={26} height={26} aria-hidden="true" />
            </span>
            <span className="brand-meta">
              <span className="brand-name">Shorts Studio</span>
              <span className="brand-sub">Desktop 9:16 · AI Engine</span>
            </span>
          </a>

          <nav aria-label="Основная навигация">
            <ul className="nav-links">
              <li>
                <a href="#about" className={activeNav === 'about' ? 'active' : ''}>
                  О студии
                </a>
              </li>
              <li>
                <a href="#modules" className={activeNav === 'modules' ? 'active' : ''}>
                  Модули
                </a>
              </li>
              <li>
                <a href="#gallery" className={activeNav === 'gallery' ? 'active' : ''}>
                  Атмосфера
                </a>
              </li>
              <li>
                <a href="#download" className={activeNav === 'download' ? 'active' : ''}>
                  Скачать .exe
                </a>
              </li>
              <li>
                <a href="#teams" className={activeNav === 'teams' ? 'active' : ''}>
                  Командам
                </a>
              </li>
            </ul>
          </nav>

          <div className="header-actions">
            <button
              type="button"
              className="btn btn-outline btn-sm header-motion-btn"
              onClick={() => setMotionPaused((v) => !v)}
              aria-label={motionPaused ? 'Возобновить анимации' : 'Пауза анимаций'}
            >
              {motionPaused ? <Play size={13} /> : <Pause size={13} />}
              <span className="motion-btn-label">{motionPaused ? 'Старт' : 'Пауза'}</span>
            </button>
            <button
              type="button"
              className="btn btn-outline btn-sm header-theme-btn"
              onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
              aria-label="Сменить тему оформления"
            >
              {theme === 'light' ? <Sun size={14} /> : <Moon size={14} />}
            </button>
            <a href="#download" className="btn btn-primary btn-sm header-desktop-cta">
              <Download size={14} /> Скачать v{RELEASE_CONFIG.version}
            </a>
            <button
              type="button"
              className="btn btn-outline btn-sm menu-trigger"
              aria-label="Открыть меню"
              aria-expanded={drawerOpen}
              onClick={() => setDrawerOpen(true)}
            >
              <Menu size={18} />
            </button>
          </div>
        </div>
      </header>

      <main id="top">
        {/* FULL-BLEED EDITORIAL HERO */}
        <section className="hero">
          <div className="hero-bg" aria-hidden="true">
            <img src="./img/hero-studio.jpg" alt="" />
          </div>

          <div className="site-container hero-grid">
            <div>
              <div className="hero-pill">
                <span className="hero-dot" aria-hidden="true" />
                <span>Windows x64 · FFmpeg + AI · 100% Local</span>
              </div>

              <h1 className="hero-title">
                Скорость монтажа.<br />
                <em>Характер</em> в каждом кадре.
              </h1>

              <p className="hero-lead">
                Десктопный комбайн для создания Shorts, Reels и TikTok из длинных видео.
                Умная нарезка без чужой рекламы, 3 сетки кадра 9:16, баннеры на 10–12с и локальный рендер без облачных очередей.
              </p>

              <div className="hero-cta-row">
                <a href={setupHref} className="btn btn-primary" download="Shorts.Studio.Setup.1.0.0.exe">
                  <Download size={16} /> Скачать Setup (.exe · {RELEASE_CONFIG.installerSize})
                </a>
                <a
                  href={RELEASE_CONFIG.githubRepoUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-outline"
                >
                  <Github size={16} /> {RELEASE_CONFIG.githubRepoSlug}
                </a>
                <a href="#modules" className="btn btn-outline">
                  Модули
                </a>
              </div>

              <div className="hero-metrics">
                <div>
                  <div className="hero-metric-num">01 / AI + SPONSORBLOCK</div>
                  <div className="hero-metric-label">Точная нарезка под выбранную длину с пропуском чужой рекламы</div>
                </div>
                <div>
                  <div className="hero-metric-num">02 / 3 СЕТКИ 9:16</div>
                  <div className="hero-metric-label">Blur-Fill, Split 60/40 с залипалкой и Reaction 40/60 с вебкой</div>
                </div>
                <div>
                  <div className="hero-metric-num">03 / ЧИСТЫЙ LOCAL-FIRST</div>
                  <div className="hero-metric-label">Ключи API, токены и рендеры остаются только на вашем ПК</div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ABOUT / PHILOSOPHY SECTION */}
        <section className="section-padding section-divider" id="about">
          <div className="site-container about-grid">
            <div className="reveal-card">
              <div
                className="photo-frame"
                role="button"
                tabIndex={0}
                onClick={() => setLightboxItem(GALLERY_ITEMS[1])}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setLightboxItem(GALLERY_ITEMS[1]);
                  }
                }}
              >
                <img src="./img/studio-desk.jpg" alt="Рабочий стол видеомонтажёра Shorts Studio" />
                <span className="photo-coord-tag">1080 × 1920 PX · H.264 / AAC · MIDROLL 10–12S</span>
              </div>
            </div>

            <div className="reveal-card">
              <span className="eyebrow">Архитектура студии</span>
              <h2 className="section-title">Ничего лишнего. Только ваш темп, точность и чистый рендер.</h2>
              <p className="section-lead">
                Shorts Studio создана для тех, кто выпускает короткие ролики потоком и не готов зависеть от облачных тарифов с вотермарками или ручной рутины в тяжёлых монтажных программах.
              </p>

              <div className="about-pillars">
                <div className="pillar-item">
                  <div className="pillar-num">01</div>
                  <div>
                    <h3 className="pillar-title">Абсолютная автономность на вашем ПК</h3>
                    <p className="pillar-desc">
                      Внутри `.exe` нет чужих ключей и скрытой выгрузки. Все проекты, токены и готовые MP4 хранятся локально в вашем профиле Windows.
                    </p>
                  </div>
                </div>

                <div className="pillar-item">
                  <div className="pillar-num">02</div>
                  <div>
                    <h3 className="pillar-title">Точное соблюдение партнёрских регламентов</h3>
                    <p className="pillar-desc">
                      Для видео длиннее 20с баннер автоматически ставится на 10–12 секунде, поддерживается хромакей, безопасные отступы и ERID-маркировка.
                    </p>
                  </div>
                </div>

                <div className="pillar-item">
                  <div className="pillar-num">03</div>
                  <div>
                    <h3 className="pillar-title">Открытая сборка через GitHub Actions</h3>
                    <p className="pillar-desc">
                      Исходный код открыт для проверки, а любой дистрибутив можно сверить по контрольной сумме SHA-256 прямо на этом сайте.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* FILTERABLE MODULES LEDGER */}
        <section className="section-padding section-divider modules-section" id="modules">
          <div className="site-container">
            <div className="section-header reveal-card">
              <div>
                <span className="eyebrow">Инструментарий</span>
                <h2 className="section-title">Модули и возможности</h2>
                <p className="section-lead">
                  От поиска хайлайтов в двухчасовом стриме до пакетной публикации готовых шортсов в один клик.
                </p>
              </div>

              <div className="filter-tabs" role="tablist" aria-label="Фильтр модулей">
                {(
                  [
                    ['all', 'Все модули'],
                    ['ai', 'AI и Нарезка'],
                    ['formats', 'Форматы 9:16'],
                    ['render', 'Рендер и Постинг'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={moduleFilter === key}
                    className={`tab-btn ${moduleFilter === key ? 'active' : ''}`}
                    onClick={() => setModuleFilter(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="modules-ledger">
              {visibleModules.map((mod) => (
                <article
                  key={mod.id}
                  className={`module-card reveal-card ${mod.signature ? 'is-signature' : ''}`}
                >
                  <div>
                    <div className="module-top">
                      <div>
                        {mod.badge && <span className="module-badge">{mod.badge}</span>}
                        <h3 className="module-name">{mod.title}</h3>
                      </div>
                      <span className="module-spec">{mod.spec}</span>
                    </div>
                    <p className="module-desc">{mod.desc}</p>
                  </div>
                  <div className="module-foot">
                    <span>{mod.meta}</span>
                    <a href="#download" className="doc-link-btn">
                      Входит в сборку →
                    </a>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* ATMOSPHERE GALLERY WITH LIGHTBOX */}
        <section className="section-padding section-divider" id="gallery">
          <div className="site-container">
            <div className="section-header reveal-card">
              <div>
                <span className="eyebrow">Визуальный контур</span>
                <h2 className="section-title">Атмосфера Shorts Studio</h2>
                <p className="section-lead">
                  Создано для комфортной ночной и дневной работы с потоком видео. Нажмите на любой снимок, чтобы открыть крупнее.
                </p>
              </div>
            </div>

            <div className="gallery-grid">
              {GALLERY_ITEMS.map((item) => (
                <figure
                  key={item.kicker}
                  className="gallery-item reveal-card"
                  role="button"
                  tabIndex={0}
                  onClick={() => setLightboxItem(item)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setLightboxItem(item);
                    }
                  }}
                >
                  <img src={item.src} alt={item.title} />
                  <figcaption className="gallery-caption">
                    <div className="gallery-kicker">{item.kicker}</div>
                    <div className="gallery-title">{item.title}</div>
                  </figcaption>
                </figure>
              ))}
            </div>
          </div>
        </section>

        {/* DOWNLOAD & VERIFICATION */}
        <section className="section-padding section-divider" id="download">
          <div className="site-container">
            <div className="section-header reveal-card">
              <div>
                <span className="eyebrow">Релиз Windows x64</span>
                <h2 className="section-title">Скачать v{RELEASE_CONFIG.version}</h2>
                <p className="section-lead">
                  В дистрибутив уже включены `FFmpeg` и `FFprobe` — запуск с первого клика без установки Node.js.
                </p>
              </div>
              <a
                className="btn btn-outline btn-sm"
                href={RELEASE_CONFIG.githubRepoUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Github size={15} /> github.com/{RELEASE_CONFIG.githubRepoSlug}
              </a>
            </div>

            <div className="standards-grid reveal-card">
              <div className="standard-box">
                <div className="standard-index">01</div>
                <h3 className="standard-title">Всё внутри</h3>
                <p className="standard-text">Встроенные кодеки FFmpeg/FFprobe готовы к рендеру сразу после установки.</p>
              </div>
              <div className="standard-box">
                <div className="standard-index">02</div>
                <h3 className="standard-title">Чистая передача</h3>
                <p className="standard-text">Ваши API-ключи не вшиваются в `.exe` — смело делитесь сборкой с командой.</p>
              </div>
              <div className="standard-box">
                <div className="standard-index">03</div>
                <h3 className="standard-title">SHA-256 защита</h3>
                <p className="standard-text">Подлинность файла проверяется локально в браузере без отправки на сервер.</p>
              </div>
              <div className="standard-box">
                <div className="standard-index">04</div>
                <h3 className="standard-title">Веб + Десктоп</h3>
                <p className="standard-text">Сохраняйте гибкость: работайте как в отдельном окне, так и через локальный веб-интерфейс.</p>
              </div>
            </div>

            <div className="download-grid">
              <div className="download-panel reveal-card">
                <h3>Официальные сборки Windows</h3>
                <div className="hash-box">
                  <div className="hash-row-head">
                    <strong>{RELEASE_CONFIG.installerFile}</strong>
                    <span>{RELEASE_CONFIG.installerSize} • Установщик</span>
                  </div>
                  <code>SHA-256: {RELEASE_CONFIG.installerSha256}</code>
                </div>
                <div className="hash-box">
                  <div className="hash-row-head">
                    <strong>{RELEASE_CONFIG.portableFile}</strong>
                    <span>{RELEASE_CONFIG.portableSize} • Portable .exe</span>
                  </div>
                  <code>SHA-256: {RELEASE_CONFIG.portableSha256}</code>
                </div>
                <div className="form-actions-row">
                  <a
                    className="btn btn-primary"
                    href={setupHref}
                    download="Shorts.Studio.Setup.1.0.0.exe"
                  >
                    <Download size={16} /> Скачать Setup ({RELEASE_CONFIG.installerSize})
                  </a>
                  <a
                    className="btn btn-outline"
                    href={portableHref}
                    download="Shorts.Studio.1.0.0.exe"
                  >
                    <Download size={15} /> Portable ({RELEASE_CONFIG.portableSize})
                  </a>
                  <a
                    className="btn btn-outline"
                    href={RELEASE_CONFIG.releasesUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <Github size={15} /> Releases
                  </a>
                  <button type="button" className="btn btn-outline" onClick={handleCopyCheckCommand}>
                    {copiedCmd ? <CheckCircle2 size={15} /> : <Copy size={15} />}
                    {copiedCmd ? 'Скопировано' : 'Get-FileHash'}
                  </button>
                </div>
              </div>

              <div className="download-panel reveal-card">
                <h3>
                  <FileCheck2 size={18} /> Проверка подлинности файла (.exe)
                </h3>
                <p>
                  Выберите скачанный `.exe`, чтобы убедиться в полном совпадении контрольной суммы с официальным релизом.
                </p>
                <div className="verify-dropzone">
                  <label htmlFor="exe-verify-input" className="verify-label">
                    Выбрать .exe с компьютера:
                  </label>
                  <input
                    id="exe-verify-input"
                    type="file"
                    accept=".exe"
                    onChange={(e) => handleVerifyExe(e.target.files?.[0])}
                  />
                  {hashState.status === 'computing' && (
                    <div className="status-banner">Вычисляем SHA-256 для {hashState.fileName}...</div>
                  )}
                  {(hashState.status === 'match-installer' || hashState.status === 'match-portable') && (
                    <div className="status-banner ok">
                      <strong>Оригинал подтверждён!</strong> Совпадает с v{RELEASE_CONFIG.version} (
                      {hashState.status === 'match-installer' ? 'Setup' : 'Portable'}).
                      <div className="hash-digest-code">{hashState.digest}</div>
                    </div>
                  )}
                  {hashState.status === 'mismatch' && (
                    <div className="status-banner bad">
                      <strong>Хэш не совпадает с релизом v{RELEASE_CONFIG.version}.</strong>
                      <div className="hash-digest-code">Получено: {hashState.digest}</div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* TEAMS / B2B PLANS */}
        <section className="section-padding section-divider" id="teams">
          <div className="site-container">
            <div className="section-header reveal-card">
              <div>
                <span className="eyebrow">Масштаб и внедрение</span>
                <h2 className="section-title">Для соло-креаторов и агентств</h2>
                <p className="section-lead">
                  Пользуйтесь базовой сборкой бесплатно или закажите кастомные регламенты и сопровождение под вашу команду.
                </p>
              </div>
              <button type="button" className="btn btn-primary" onClick={() => setTeamModalOpen(true)}>
                Обсудить подключение
              </button>
            </div>

            <div className="tiers-grid">
              <article className="tier-card reveal-card">
                <div>
                  <span className="module-badge">Community MIT</span>
                  <h3>Соло-старт</h3>
                  <div className="tier-price">0 ₽</div>
                  <p>
                    Полный набор форматов 9:16, AI-нарезка, локальный рендер FFmpeg и публикация через собственные OAuth-ключи.
                  </p>
                </div>
                <a href="#download" className="btn btn-outline btn-sm">
                  Скачать сборку
                </a>
              </article>

              <article className="tier-card featured reveal-card">
                <div>
                  <span className="module-badge">Для команд</span>
                  <h3>Agency Pack</h3>
                  <div className="tier-price">По запросу</div>
                  <p>
                    Пакет готовых пресетов под ваши партнёрки, единые шаблоны плашек для всех нарезчиков и приоритетная поддержка.
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => {
                    setB2bPlan('Agency Pack');
                    setTeamModalOpen(true);
                  }}
                >
                  Оставить заявку
                </button>
              </article>

              <article className="tier-card reveal-card">
                <div>
                  <span className="module-badge">White-Label</span>
                  <h3>Корпоративный</h3>
                  <div className="tier-price">Индивидуально</div>
                  <p>
                    Брендированный `.exe` под ключ с цифровой подписью, доработками пайплайна и выделенным SLA.
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => {
                    setB2bPlan('Корпоративный / White-Label');
                    setTeamModalOpen(true);
                  }}
                >
                  Запросить аудит
                </button>
              </article>
            </div>
          </div>
        </section>
      </main>

      {/* CLEAN FOOTER WITH QUIET LEGAL LINKS */}
      <footer className="site-footer">
        <div className="site-container">
          <div className="footer-inner">
            <a href="#top" className="brand-lockup">
              <span className="brand-crest">
                <img src="./icon.svg" alt="" width={22} height={22} aria-hidden="true" />
              </span>
              <span className="brand-meta">
                <span className="brand-name">Shorts Studio</span>
                <span className="brand-sub">Desktop 9:16 Studio</span>
              </span>
            </a>

            <nav className="footer-nav" aria-label="Навигация в подвале">
              <a href="#about">О студии</a>
              <a href="#modules">Модули</a>
              <a href="#gallery">Атмосфера</a>
              <a href="#download">Скачать</a>
              <a href="#teams">Командам</a>
              <a href={RELEASE_CONFIG.githubRepoUrl} target="_blank" rel="noopener noreferrer">
                GitHub: {RELEASE_CONFIG.githubRepoSlug}
              </a>
            </nav>
          </div>

          <div className="footer-legal-row">
            <nav className="footer-legal-links" aria-label="Правовая информация">
              {LEGAL_DOCS.map((doc) => (
                <button
                  key={doc.id}
                  type="button"
                  className="doc-link-btn"
                  onClick={() => setActiveDoc(doc)}
                >
                  {doc.shortTitle}
                </button>
              ))}
            </nav>
            <span className="footer-copy">© 2026 Shorts Studio • MIT License</span>
          </div>
        </div>
      </footer>

      {/* MOBILE DRAWER */}
      <dialog
        ref={drawerRef}
        className="mobile-drawer"
        aria-label="Мобильное меню"
        onCancel={(e) => {
          e.preventDefault();
          setDrawerOpen(false);
        }}
        onClick={(e) => {
          if (drawerSheetRef.current && !drawerSheetRef.current.contains(e.target as Node)) {
            setDrawerOpen(false);
          }
        }}
      >
        <div ref={drawerSheetRef} className="drawer-sheet">
          <div className="drawer-head">
            <span className="brand-name">Shorts Studio</span>
            <button type="button" className="btn btn-outline btn-sm" aria-label="Закрыть меню" onClick={() => setDrawerOpen(false)}>
              <X size={16} />
            </button>
          </div>
          <div className="drawer-links">
            <a href="#about" onClick={() => setDrawerOpen(false)}>О студии</a>
            <a href="#modules" onClick={() => setDrawerOpen(false)}>Модули</a>
            <a href="#gallery" onClick={() => setDrawerOpen(false)}>Атмосфера</a>
            <a href="#download" onClick={() => setDrawerOpen(false)}>Скачать .exe</a>
            <a href="#teams" onClick={() => setDrawerOpen(false)}>Командам</a>
          </div>
          <div className="form-actions-row">
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            >
              {theme === 'light' ? <Sun size={14} /> : <Moon size={14} />}
              {theme === 'light' ? 'Светлая тема' : 'Тёмная тема'}
            </button>
          </div>
        </div>
      </dialog>

      {/* TEAM INQUIRY MODAL */}
      <dialog
        ref={teamModalRef}
        className="app-dialog"
        aria-labelledby="team-modal-title"
        onCancel={(e) => {
          e.preventDefault();
          setTeamModalOpen(false);
        }}
        onClick={(e) => {
          if (e.target === teamModalRef.current) setTeamModalOpen(false);
        }}
      >
        <div className="modal-header">
          <div>
            <span className="eyebrow">Подключение</span>
            <h3 id="team-modal-title">Заявка для команды</h3>
          </div>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            aria-label="Закрыть окно"
            onClick={() => setTeamModalOpen(false)}
          >
            <X size={16} />
          </button>
        </div>
        <form className="modal-body" onSubmit={handleSubmitTeam} noValidate>
          <div className="field">
            <span className="field-group-label">Масштаб команды</span>
            <div className="chip-grid">
              {['1–3 ПК', '4–10 ПК', 'Студия 10+'].map((size) => (
                <button
                  key={size}
                  type="button"
                  className={`choice-chip ${seatSize === size ? 'selected' : ''}`}
                  onClick={() => setSeatSize(size)}
                >
                  {size}
                </button>
              ))}
            </div>
          </div>

          <div className="form-row-2">
            <div className="field">
              <label htmlFor="modal-plan">Формат</label>
              <select
                id="modal-plan"
                className="input"
                value={b2bPlan}
                onChange={(e) => setB2bPlan(e.target.value)}
              >
                <option value="Agency Pack">Agency Pack</option>
                <option value="Корпоративный / White-Label">Корпоративный / White-Label</option>
                <option value="Кастомная доработка">Кастомная доработка</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="modal-name">Ваше имя *</label>
              <input
                id="modal-name"
                className="input"
                required
                value={b2bName}
                onChange={(e) => setB2bName(e.target.value)}
                placeholder="Александр"
              />
            </div>
          </div>

          <div className="field">
            <label htmlFor="modal-contact">Telegram или Email *</label>
            <input
              id="modal-contact"
              className="input"
              required
              value={b2bContact}
              onChange={(e) => setB2bContact(e.target.value)}
              placeholder="@username или team@company.ru"
            />
          </div>

          <div className="field">
            <label htmlFor="modal-msg">Задача и площадки</label>
            <textarea
              id="modal-msg"
              rows={2}
              className="input"
              value={b2bMessage}
              onChange={(e) => setB2bMessage(e.target.value)}
              placeholder="Какие рекламные регламенты, баннеры и площадки нужны..."
            />
          </div>

          <label className="check-label">
            <input
              type="checkbox"
              checked={b2bConsent}
              onChange={(e) => setB2bConsent(e.target.checked)}
            />
            <span>
              Согласен с{' '}
              <button
                type="button"
                className="doc-link-btn"
                onClick={() => setActiveDoc(LEGAL_DOCS.find((d) => d.id === 'consent') || null)}
              >
                условиями обработки данных
              </button>
            </span>
          </label>

          <div className="form-actions-row">
            <button type="submit" className="btn btn-primary">
              Отправить заявку
            </button>
            {formNotice && <span className="form-notice">{formNotice}</span>}
          </div>
        </form>
      </dialog>

      {/* LIGHTBOX GALLERY MODAL */}
      <dialog
        ref={lightboxRef}
        className="app-dialog lightbox-dialog"
        aria-label="Просмотр изображения"
        onCancel={(e) => {
          e.preventDefault();
          setLightboxItem(null);
        }}
        onClick={(e) => {
          if (e.target === lightboxRef.current) setLightboxItem(null);
        }}
      >
        {lightboxItem && (
          <>
            <div className="modal-header">
              <strong>{lightboxItem.title}</strong>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                aria-label="Закрыть просмотр"
                onClick={() => setLightboxItem(null)}
              >
                <X size={16} />
              </button>
            </div>
            <img src={lightboxItem.src} alt={lightboxItem.title} className="lightbox-img" />
            <div className="lightbox-caption">
              <span>{lightboxItem.caption}</span>
              <span className="eyebrow">Shorts Studio</span>
            </div>
          </>
        )}
      </dialog>

      {/* LEGAL DOCUMENT MODAL (Opened quietly from footer / form) */}
      <dialog
        ref={legalModalRef}
        className="app-dialog"
        aria-labelledby="legal-modal-title"
        onCancel={(e) => {
          e.preventDefault();
          setActiveDoc(null);
        }}
        onClick={(e) => {
          if (e.target === legalModalRef.current) setActiveDoc(null);
        }}
      >
        {activeDoc && (
          <>
            <div className="modal-header">
              <div>
                <h3 id="legal-modal-title">{activeDoc.fullTitle}</h3>
                <span className="modal-meta">
                  {activeDoc.standardRef} • Редакция от {activeDoc.updatedAt}
                </span>
              </div>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                aria-label="Закрыть документ"
                onClick={() => setActiveDoc(null)}
              >
                <X size={16} />
              </button>
            </div>
            <div className="modal-body">
              {activeDoc.sections.map((sec) => (
                <section key={sec.heading}>
                  <h4>{sec.heading}</h4>
                  {sec.paragraphs.map((p, idx) => (
                    <p key={idx}>{p}</p>
                  ))}
                </section>
              ))}
            </div>
          </>
        )}
      </dialog>

      {toast && (
        <div className="toast-banner" role="status" aria-live="polite">
          {toast}
        </div>
      )}

      {!cookieAck && (
        <aside className="cookie-pill" aria-label="Уведомление о локальном хранилище">
          <span>
            Сохраняем только выбранную тему в браузере.{' '}
            <button
              type="button"
              className="doc-link-btn"
              onClick={() => setActiveDoc(LEGAL_DOCS.find((d) => d.id === 'cookies') || null)}
            >
              Подробнее
            </button>
          </span>
          <button type="button" className="btn btn-primary btn-sm" onClick={ackCookies}>
            Ок
          </button>
        </aside>
      )}
    </div>
  );
}
