// باید پیش از هر import دیگری بارگذاری شود: تست‌ها همیشه بدون کلید API و با تاریخ مرجع ثابت اجرا می‌شوند
// (dotenv مقدار موجود در محیط را بازنویسی نمی‌کند).
process.env.OPENAI_API_KEY = '';
process.env.AVALAI_API_KEY = '';
process.env.AI_BASE_URL = '';
process.env.REFERENCE_DATE = '1405/09/24';
process.env.PIPER_BIN = 'tests/__no_piper__'; // تست‌های عمومی بدون Piper؛ تست جدای piper.test.js خودش آن را روشن می‌کند
