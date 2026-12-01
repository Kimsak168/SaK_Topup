# Telegram Store Bot

A separate Python Telegram bot built with `pyTelegramBotAPI`. It uses the provider endpoints described in the setup request, caches products and order state in MongoDB, and polls `/changes` every 30 seconds by default.

## Setup

1. Create a Telegram bot with BotFather for the store bot and get its token. If you also use the website customer Mini App, create a different bot for its webhook.
2. Create a MongoDB database and copy `.env.example` to `.env`.
3. Set `TELEGRAM_STORE_BOT_TOKEN`, `MONGODB_URI`, your numeric Telegram ID in `BOT_ADMIN_IDS`, and a stable Fernet key in `BOT_ENCRYPTION_KEY`. The store bot uses long polling, so give it a bot token that is not configured with a webhook.
   To show custom product images saved in the website admin, set `STORE_MONGODB_DB_NAME` to the same database name used by the website's `MONGODB_DB_NAME`.
4. Put the provider connection code in `CONNECTION_CODE` for the first launch. It is encrypted and saved in MongoDB. Remove it from `.env` after initialization; future launches load it from MongoDB and decrypt it with `BOT_ENCRYPTION_KEY`.
5. Install and run:

   ```powershell
   python -m venv .venv
   .\.venv\Scripts\Activate.ps1
   pip install -r requirements.txt
   python bot.py
   ```

Generate an encryption key with:

```powershell
python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
```

Keep `BOT_ENCRYPTION_KEY` backed up and private. It is needed to decrypt the provider connection stored in MongoDB. Never commit `.env` or send the Telegram bot token or provider connection code in chat. If a key has been exposed, rotate it at the provider first.

## Commands and behavior

- `/start` displays Shop and Help buttons; admins also see Supplier balance. `/help` explains ordering and delivery.
- Products are refreshed from `GET /products` when opened and before purchase. Supplier image URLs are shown when provided; custom HTTPS images saved in the website's Digital Products admin are also used when `STORE_MONGODB_DB_NAME` points to the website database. The local cache is also refreshed after `/changes` events.
- Products show their delivery method, stock, and price. Buyers review the order and confirm before it is sent to the supplier.
- A purchase calls `POST /purchase`. Returned codes are sent to the buyer whether the catalogue marked the product manual or instant. If codes are not returned yet, the bot tracks the provider order and polls `GET /order/{order_id}` until codes arrive, then sends them automatically. Failed Telegram sends are retried by the sync loop.
- `/sync` and `/orders` are restricted to IDs in `BOT_ADMIN_IDS`.
- Supplier balance shows the supplier account balance to admins only. It is not a customer wallet; this bot has no customer payment endpoint.
- Supplier balance snapshots, provider events, product cache, encrypted connection code, and orders are stored in MongoDB.

## Important

The provider's `your_price` is displayed as the product price. This bot does not collect payment from customers or add a retail margin. Any successful `/purchase` consumes the bot owner's supplier balance, so connect a payment/approval flow before opening purchases to the public.

The bot uses long polling for Telegram and the provider's `/changes` endpoint, so it does not need a public webhook URL. The website customer Mini App uses `TELEGRAM_CUSTOMER_BOT_TOKEN`; do not use the store bot token for that webhook.
