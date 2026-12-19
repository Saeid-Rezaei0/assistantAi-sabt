// همه‌ی تنظیمات از متغیرهای محیطی (.env) خوانده می‌شود.
import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = (k, d = '') => (process.env[k] ?? '').trim() || d;
const num = (k, d) => { const v = Number(process.env[k]); return Number.isFinite(v) && process.env[k] !== '' ? v : d; };

const apiKey = env('OPENAI_API_KEY') || env('AVALAI_API_KEY');

export const config = {
  port: num('PORT', 3010),
  sourceDir: path.resolve(ROOT, env('SOURCE_DIR', 'data/source')),

  // پایگاه داده (PostgreSQL + pgvector)
  databaseUrl: env('DATABASE_URL') || `postgres://${env('POSTGRES_USER', 'sabt')}:${encodeURIComponent(env('POSTGRES_PASSWORD', 'sabt_dev_pass'))}@${env('POSTGRES_HOST', 'localhost')}:${env('POSTGRES_PORT', '55433')}/${env('POSTGRES_DB', 'sabt_assistant')}`,

  // مدل‌ها (سازگار با OpenAI؛ برای فاز لوکال کافی است AI_BASE_URL به Ollama/vLLM اشاره کند)
  ai: {
    apiKey,
    baseUrl: (env('AI_BASE_URL') || (env('AVALAI_API_KEY') && !env('OPENAI_API_KEY') ? 'https://api.avalai.ir/v1' : 'https://api.openai.com/v1')).replace(/\/+$/, ''),
    answerModel: env('ANSWER_MODEL', 'gpt-4.1-mini'),
    plannerModel: env('PLANNER_MODEL', 'gpt-4.1-mini'),
    casesModel: env('CASES_MODEL', 'gpt-4.1-mini'),                 // فهم سؤال‌های دستیار پرونده‌ها (دقیق‌تر از nano، هر سؤال ~۰٫۰۰۰۵ دلار؛ سؤال تکراری رایگان)
    embedModel: env('EMBED_MODEL', 'text-embedding-3-large'),
    embedDims: num('EMBED_DIMS', 1536),
    embedBaseUrl: (env('EMBED_BASE_URL') || '').replace(/\/+$/, ''), // اگر خالی باشد همان AI_BASE_URL
    maxAnswerTokens: num('MAX_ANSWER_TOKENS', 700),
    timeoutMs: num('AI_TIMEOUT_MS', 30000),
  },

  // گفتار از طریق API (ارزان‌ترین مدل‌های OpenAI؛ VOICE_ENGINE=browser یعنی فقط صدای رایگان مرورگر)
  voice: {
    engine: env('VOICE_ENGINE', 'api'),
    baseUrl: (env('VOICE_BASE_URL') || '').replace(/\/+$/, ''),      // خالی = همان AI_BASE_URL
    sttModel: env('STT_MODEL', 'gpt-4o-transcribe'),                // تبدیل گفتار به متن (حدود ۰٫۰۰۶ دلار برای هر دقیقه)
    // صدای انسانی عصبی مایکروسافت (دلارا/فرید) روی سرور: فقط اگر کلید Azure Speech داده شود (پلن رایگان F0: ۵۰۰ هزار نویسه در ماه)
    azureKey: env('AZURE_SPEECH_KEY'),
    azureRegion: env('AZURE_SPEECH_REGION', 'westeurope'),
    ttsDailyChars: num('TTS_DAILY_CHARS', 150000),
    sttDailySeconds: num('STT_DAILY_SECONDS', 7200),
  },

  rag: {
    topK: num('RAG_TOP_K', 14),            // تعداد قطعه‌ی نهایی
    contextChars: num('RAG_CONTEXT_CHARS', 9000), // سقف متن ارسالی به مدل (کنترل مصرف توکن)
    minVectorSim: num('RAG_MIN_SIM', 0.40),      // کمتر از این یعنی سؤال به اسناد ربط ندارد (تنظیم‌شده برای text-embedding-3-large روی ۵۸ سؤال مرتبط و ۱۸ نامرتبط)
    semanticCacheSim: num('SEMANTIC_CACHE_SIM', 0.97),
  },

  // تاریخ مرجع برای محاسبه‌ی «تا امروز» (خالی = امروز). قالب: 1405/09/24
  referenceDate: env('REFERENCE_DATE'),
  dailyTokenLimit: num('DAILY_TOKEN_LIMIT', 300000),
  trustProxy: env('TRUST_PROXY'),

  // ورود کاربران: شماره همراه + کد ملی، سپس کد پیامکی یا رمزی که مدیر گذاشته
  auth: {
    enabled: env('AUTH', 'on') !== 'off',          // AUTH=off فقط برای توسعه‌ی محلی
    // direct: شماره همراه + کد ملی کاربر تعریف‌شده → ورود فوری · secure: سپس کد پیامکی یا رمز مدیر
    mode: env('LOGIN_MODE', 'direct') === 'secure' ? 'secure' : 'direct',
    sessionHours: num('SESSION_HOURS', 12),
    nidChecksum: env('NATIONAL_ID_CHECKSUM', 'off') === 'on', // بررسی رقم کنترل کد ملی
    smsDev: env('SMS_DEV_MODE') === '1',            // کد را به‌جای پیامک در لاگ سرور چاپ می‌کند
    smsDailyLimit: num('SMS_DAILY_LIMIT', 300),
    faraz: { apiKey: env('FARAZ_API_KEY'), pattern: env('FARAZ_PATTERN_CODE'), line: env('FARAZ_LINE_NUMBER'), url: env('SMS_URL', 'https://api.iranpayamak.com/ws/v1/sms/pattern') },
    admin: { name: env('ADMIN_NAME'), phone: env('ADMIN_PHONE'), nationalId: env('ADMIN_NATIONAL_ID'), password: env('ADMIN_PASSWORD') },
  },
};

export const hasAI = () => !!config.ai.apiKey || /localhost|127\.0\.0\.1|ollama|host\.docker\.internal/.test(config.ai.baseUrl);

export const REFUSAL = 'امکان پاسخگویی به این سوال را ندارم.';
