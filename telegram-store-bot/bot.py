from __future__ import annotations

import base64
import binascii
import html
import json
import logging
import math
import os
import re
import threading
import time
from contextlib import nullcontext
from datetime import datetime, timezone
from decimal import ROUND_UP, Decimal
from io import BytesIO
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import requests
import telebot
from cryptography.fernet import Fernet, InvalidToken
from dotenv import dotenv_values, load_dotenv
from PIL import Image, ImageDraw, ImageFont, ImageOps
from pymongo import ASCENDING, MongoClient, ReplaceOne
from pymongo.errors import DuplicateKeyError
from telebot import types


root_environment = dotenv_values(Path(__file__).resolve().parent.parent / ".env.local")
configured_store_token = root_environment.get("TELEGRAM_STORE_BOT_TOKEN", "")
if configured_store_token:
    os.environ.setdefault("TELEGRAM_STORE_BOT_TOKEN", configured_store_token)
load_dotenv(Path(__file__).with_name(".env"), override=False)
logging.basicConfig(
    level=os.getenv("LOG_LEVEL", "INFO").upper(),
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
)
log = logging.getLogger("telegram-store-bot")


def required_env(name: str) -> str:
    value = os.getenv(name, "").strip()
    if not value:
        raise RuntimeError(f"{name} must be configured")
    return value


BOT_TOKEN = required_env("TELEGRAM_STORE_BOT_TOKEN")
admin_bot_token = (os.getenv("TELEGRAM_BOT_TOKEN") or root_environment.get("TELEGRAM_BOT_TOKEN") or "").strip()
CATALOGUE_ONLY = BOT_TOKEN == admin_bot_token
ENCRYPTION_KEY = required_env("BOT_ENCRYPTION_KEY").encode("ascii")
try:
    cipher = Fernet(ENCRYPTION_KEY)
except (ValueError, TypeError) as exc:
    raise RuntimeError("BOT_ENCRYPTION_KEY must be a valid Fernet key") from exc

try:
    ADMIN_IDS = {int(value.strip()) for value in os.getenv("BOT_ADMIN_IDS", "").split(",") if value.strip()}
except ValueError as exc:
    raise RuntimeError("BOT_ADMIN_IDS must contain comma-separated Telegram numeric IDs") from exc
if not ADMIN_IDS:
    raise RuntimeError("Set at least one numeric Telegram ID in BOT_ADMIN_IDS")

try:
    SYNC_INTERVAL = max(10, int(os.getenv("SYNC_INTERVAL_SECONDS", "30")))
except ValueError as exc:
    raise RuntimeError("SYNC_INTERVAL_SECONDS must be an integer") from exc

mongo = MongoClient(required_env("MONGODB_URI"), serverSelectionTimeoutMS=10000)
db = mongo[os.getenv("MONGODB_DB_NAME", "saksuuu_topup_telegram").strip() or "saksuuu_topup_telegram"]
store_db_name = os.getenv("STORE_MONGODB_DB_NAME", "").strip()
product_image_overrides = mongo[store_db_name]["larastock_price_overrides"] if store_db_name else None
settings = db["bot_settings"]
products = db["products"]
orders = db["orders"]
events = db["provider_events"]
balance_snapshots = db["balance_snapshots"]
processed_callbacks = db["processed_callbacks"]
orders.create_index([("provider_order_id", ASCENDING)], unique=True, sparse=True)
orders.create_index([("status", ASCENDING), ("created_at", ASCENDING)])
products.create_index([("product_id", ASCENDING)], unique=True)
events.create_index([("event_id", ASCENDING)], unique=True, sparse=True)
processed_callbacks.create_index([("callback_id", ASCENDING)], unique=True)

bot = telebot.TeleBot(BOT_TOKEN, parse_mode="HTML", threaded=True)
purchase_locks: dict[tuple[int, str], threading.Lock] = {}
purchase_locks_guard = threading.Lock()
SHOP_BUTTON = "Shop"
TOPUP_BUTTON = "Game Top-Up"
TOPUP_URL = "https://www.rieltopup.store/games"
BALANCE_BUTTON = "Supplier balance"
HELP_BUTTON = "Help"
PRODUCT_MARGIN = Decimal("0.30")
PRODUCTS_PER_PAGE = 8
PRODUCT_IMAGES = Path(__file__).resolve().parent.parent / "public" / "images"
BRAND_IMAGES = {path.stem: path for path in (PRODUCT_IMAGES / "products" / "brands").glob("*.webp")}
BRAND_ALIASES = {
    "claude": "anthropic",
    "chatgpt": "openai",
    "codex": "openai",
    "gemini": "googlegemini",
    "grok": "xai",
    "hama vpn": "hidemyass",
    "kimi & deepseek": "kimideepseek",
    "hotmail": "microsoftoutlook",
    "outlook": "microsoftoutlook",
}


class ProviderError(Exception):
    pass


def parse_connection_code(code: str) -> dict[str, str]:
    value = code.strip()
    if not value.startswith("conn_"):
        raise RuntimeError("CONNECTION_CODE must start with conn_")
    encoded = value[len("conn_"):]
    try:
        raw = base64.urlsafe_b64decode(encoded + "=" * (-len(encoded) % 4))
        payload = json.loads(raw)
    except (binascii.Error, UnicodeDecodeError, json.JSONDecodeError, ValueError) as exc:
        raise RuntimeError("CONNECTION_CODE is not valid encoded JSON") from exc
    api_key = payload.get("k") if isinstance(payload, dict) else None
    api_url = payload.get("u") if isinstance(payload, dict) else None
    parsed_url = urlparse(api_url) if isinstance(api_url, str) else None
    if not isinstance(api_key, str) or not api_key.strip() or not parsed_url or parsed_url.scheme != "https" or not parsed_url.netloc:
        raise RuntimeError("CONNECTION_CODE must contain a non-empty key and an HTTPS API URL")
    return {"api_key": api_key.strip(), "api_url": api_url.rstrip("/")}


def initialize_connection() -> None:
    stored = settings.find_one({"_id": "provider_connection"})
    bootstrap_code = os.getenv("CONNECTION_CODE", "").strip()
    if stored:
        encrypted_code = stored.get("connection_code_encrypted")
        if not encrypted_code:
            raise RuntimeError("The saved provider connection is missing its encrypted connection code.")
        try:
            saved_code = cipher.decrypt(encrypted_code).decode("utf-8")
            parse_connection_code(saved_code)
        except (InvalidToken, UnicodeDecodeError, RuntimeError) as exc:
            raise RuntimeError(
                "The saved provider connection cannot be decrypted or is invalid. "
                "Restore the original BOT_ENCRYPTION_KEY before starting the bot."
            ) from exc
        if bootstrap_code:
            log.warning("A provider connection is already stored; ignoring CONNECTION_CODE")
        return
    if not bootstrap_code:
        raise RuntimeError("No provider connection in MongoDB. Set CONNECTION_CODE once to initialize it.")
    parsed = parse_connection_code(bootstrap_code)
    settings.update_one(
        {"_id": "provider_connection"},
        {"$setOnInsert": {
            "connection_code_encrypted": cipher.encrypt(bootstrap_code.encode("utf-8")),
            "api_url": parsed["api_url"],
            "created_at": datetime.now(timezone.utc),
        }},
        upsert=True,
    )
    log.info("Encrypted provider connection initialized in MongoDB")


def provider_credentials() -> dict[str, str]:
    stored = settings.find_one({"_id": "provider_connection"})
    if not stored or not stored.get("connection_code_encrypted"):
        raise ProviderError("Provider connection is not configured.")
    try:
        connection_code = cipher.decrypt(stored["connection_code_encrypted"]).decode("utf-8")
    except (InvalidToken, UnicodeDecodeError) as exc:
        raise ProviderError("Stored provider connection cannot be decrypted. Check BOT_ENCRYPTION_KEY.") from exc
    try:
        return parse_connection_code(connection_code)
    except RuntimeError as exc:
        raise ProviderError("Stored provider connection is invalid.") from exc


def api_request(method: str, endpoint: str, *, params: dict[str, Any] | None = None,
                body: dict[str, Any] | None = None) -> dict[str, Any]:
    credentials = provider_credentials()
    url = f"{credentials['api_url']}/{endpoint.lstrip('/')}"
    try:
        response = requests.request(
            method,
            url,
            headers={
                "Authorization": f"Bearer {credentials['api_key']}",
                "Accept": "application/json",
                "Cache-Control": "no-cache, no-store",
                "Pragma": "no-cache",
            },
            params=params,
            json=body,
            timeout=(5, 20),
            allow_redirects=False,
        )
    except requests.RequestException as exc:
        log.warning("Provider request failed (%s %s): %s", method, endpoint, type(exc).__name__)
        raise ProviderError("The supplier API is temporarily unavailable.") from exc
    if response.is_redirect:
        raise ProviderError("The supplier API returned an unexpected redirect.")
    if response.status_code == 304:
        raise ProviderError("The supplier returned a cached response without a body.")
    try:
        data = response.json()
    except requests.JSONDecodeError as exc:
        raise ProviderError(f"The supplier API returned invalid JSON (HTTP {response.status_code}).") from exc
    if not isinstance(data, dict):
        raise ProviderError("The supplier API returned an unexpected response.")
    if not response.ok or data.get("success") is False or data.get("error"):
        # Do not log or surface response bodies: providers can echo credentials.
        provider_error = str(data.get("error") or data.get("message") or "")
        if provider_error in {"Insufficient balance", "Not enough stock"}:
            error = provider_error
        else:
            error = f"Supplier request failed (HTTP {response.status_code})."
        raise ProviderError(error)
    return data


def product_title(product: dict[str, Any]) -> str:
    return str(product.get("name_en") or product.get("name_ar") or product.get("name") or "Product").strip() or "Product"


def product_image_url(product: dict[str, Any]) -> str:
    for key in ("image_url", "imageUrl", "image", "photo_url", "thumbnail_url", "thumbnail"):
        value = product.get(key)
        if not isinstance(value, str) or not value.strip():
            continue
        try:
            parsed = urlparse(value.strip())
            if parsed.scheme == "https" and parsed.netloc and not parsed.username and not parsed.password:
                return value.strip()
        except ValueError:
            continue
    return ""


def product_brand_image(product: dict[str, Any]) -> Path:
    title = product_title(product).lower()
    for name, key in BRAND_ALIASES.items():
        if key in BRAND_IMAGES and re.search(rf"\b{name}\b", title):
            return BRAND_IMAGES[key]
    compact = re.sub(r"[^a-z0-9]", "", title)
    brand = next((key for key in sorted(BRAND_IMAGES, key=len, reverse=True) if key in compact), None)
    return BRAND_IMAGES[brand] if brand else PRODUCT_IMAGES / "riel-emblem-logo.webp"


def telegram_photo(source: Path) -> BytesIO:
    photo = BytesIO()
    with Image.open(source) as artwork:
        artwork.save(photo, format="PNG")
    photo.seek(0)
    photo.name = f"{source.stem}.png"
    return photo


def product_retail_price(product: dict[str, Any]) -> str:
    cost = Decimal(str(product["your_price"]))
    price = (cost / (1 - PRODUCT_MARGIN)).quantize(Decimal("0.01"), rounding=ROUND_UP)
    return f"${price:,.2f}"


def extract_codes(data: dict[str, Any]) -> list[str]:
    """Read delivery codes from the provider's top-level or nested order response."""
    nested = data.get("order") if isinstance(data.get("order"), dict) else {}
    raw_codes = data.get("codes")
    if not isinstance(raw_codes, list) or not raw_codes:
        nested_codes = nested.get("codes")
        if isinstance(nested_codes, list) and nested_codes:
            raw_codes = nested_codes
    if isinstance(raw_codes, list) and raw_codes:
        return [str(code).strip() for code in raw_codes if code is not None and str(code).strip()]

    # Some provider responses return one code instead of a codes array.
    for key in ("code", "voucher_code"):
        code = data.get(key) or nested.get(key)
        if isinstance(code, str) and code.strip():
            return [code.strip()]
    return []


def clean_product(raw: Any) -> dict[str, Any] | None:
    if not isinstance(raw, dict) or raw.get("id") is None:
        return None
    try:
        raw_price = raw.get("your_price")
        price = float(raw_price if raw_price is not None else raw.get("store_price"))
        if not math.isfinite(price) or price < 0:
            return None
    except (TypeError, ValueError):
        return None
    stock = raw.get("stock", 0)
    if not (stock == "unlimited" or (isinstance(stock, (int, float)) and not isinstance(stock, bool) and math.isfinite(stock) and stock >= 0)):
        stock = 0
    return {
        "product_id": str(raw["id"]),
        "name_en": str(raw.get("name_en") or "").strip(),
        "name_ar": str(raw.get("name_ar") or "").strip(),
        "desc_en": str(raw.get("desc_en") or "").strip(),
        "desc_ar": str(raw.get("desc_ar") or "").strip(),
        "image_url": product_image_url(raw),
        "your_price": price,
        "stock": stock,
        "is_manual": raw.get("is_manual") is True,
        "updated_at": datetime.now(timezone.utc),
    }


def refresh_products() -> int:
    data = api_request("GET", "/products")
    raw_products = data.get("products")
    if not isinstance(raw_products, list):
        raise ProviderError("Supplier product list is missing or malformed.")
    fresh = [product for item in raw_products if (product := clean_product(item)) is not None]
    fresh_ids = [item["product_id"] for item in fresh]
    if fresh:
        products.bulk_write([
            ReplaceOne({"product_id": item["product_id"]}, item, upsert=True)
            for item in fresh
        ])
    products.delete_many({"product_id": {"$nin": fresh_ids}})
    settings.update_one({"_id": "sync_state"}, {"$set": {"products_synced_at": datetime.now(timezone.utc)}}, upsert=True)
    return len(fresh)


def read_stock(product: dict[str, Any]) -> str:
    stock = product.get("stock", 0)
    return "Unlimited" if stock == "unlimited" else str(stock)


def is_in_stock(product: dict[str, Any]) -> bool:
    return product.get("stock") == "unlimited" or (isinstance(product.get("stock"), (int, float)) and product["stock"] > 0)


def is_admin(user_id: int) -> bool:
    return user_id in ADMIN_IDS


def main_keyboard(user_id: int) -> types.ReplyKeyboardMarkup:
    keyboard = types.ReplyKeyboardMarkup(resize_keyboard=True)
    keyboard.row(types.KeyboardButton(SHOP_BUTTON), types.KeyboardButton(TOPUP_BUTTON))
    keyboard.row(types.KeyboardButton(HELP_BUTTON))
    if is_admin(user_id):
        keyboard.row(types.KeyboardButton(BALANCE_BUTTON))
    return keyboard


def escaped(value: Any) -> str:
    return html.escape(str(value), quote=True)


def format_price(value: Any) -> str:
    try:
        amount = float(value)
        if math.isfinite(amount):
            return f"{amount:.2f}"
    except (TypeError, ValueError):
        pass
    return escaped(value)


def product_description(product: dict[str, Any], prefer_arabic: bool = False) -> str:
    localized = (product.get("desc_ar") or product.get("desc_en")) if prefer_arabic else (product.get("desc_en") or product.get("desc_ar"))
    description = localized or "The supplier has not added a description yet."
    description = str(description)
    for _ in range(3):
        decoded = html.unescape(description)
        if decoded == description:
            break
        description = decoded
    description = re.sub(r"<br\s*/?>|</p\s*>", "\n", description, flags=re.IGNORECASE)
    description = re.sub(r"<[^>]*>", "", description)
    description = re.sub(r"[ \t]+", " ", description)
    description = re.sub(r"\n{3,}", "\n\n", description).strip()
    if len(description) > 2200:
        description = description[:2197].rsplit(" ", 1)[0].rstrip() + "..."
    return description or "The supplier has not added a description yet."


def customer_provider_message(error: ProviderError) -> str:
    message = str(error).lower()
    if "not enough stock" in message or "out of stock" in message:
        return "This product just went out of stock. Please choose another product."
    if "insufficient balance" in message:
        return "This product is temporarily unavailable. Please try again later."
    return "The supplier is temporarily unavailable. Please try again in a few minutes."


def edit_or_send(chat_id: int, message_id: int | None, text: str,
                 reply_markup: types.InlineKeyboardMarkup | None = None,
                 photo_message: bool = False) -> None:
    try:
        if message_id is not None:
            keyboard = reply_markup if reply_markup is not None else types.InlineKeyboardMarkup()
            if photo_message:
                if len(text) > 1000:
                    text = text[:997].rsplit(" ", 1)[0].rstrip() + "..."
                bot.edit_message_caption(text, chat_id, message_id, reply_markup=keyboard)
            else:
                bot.edit_message_text(text, chat_id, message_id, reply_markup=keyboard)
        else:
            bot.send_message(chat_id, text, reply_markup=reply_markup)
    except telebot.apihelper.ApiTelegramException as exc:
        if "message is not modified" in str(exc).lower():
            return
        log.warning("Could not update Telegram product message: %s", type(exc).__name__)
        try:
            bot.send_message(chat_id, "I couldn't update that view. Please tap Shop and try again.")
        except telebot.apihelper.ApiTelegramException:
            log.warning("Could not send Telegram product fallback to chat %s", chat_id)


def replace_photo_message(chat_id: int, message_id: int, text: str,
                          reply_markup: types.InlineKeyboardMarkup | None = None) -> None:
    bot.send_message(chat_id, text, reply_markup=reply_markup)
    try:
        bot.delete_message(chat_id, message_id)
    except telebot.apihelper.ApiTelegramException:
        log.info("Could not remove previous Telegram product photo")


def show_product(chat_id: int, product_id: str, page: int = 0,
                 message_id: int | None = None, language_code: str = "") -> bool:
    product = products.find_one({"product_id": product_id})
    if not product:
        return False
    delivery = "Manual delivery" if product.get("is_manual") else "Instant delivery"
    name_ar = product.get("name_ar", "").strip()
    prefer_arabic = language_code.lower().startswith("ar")
    title = name_ar if prefer_arabic and name_ar else product_title(product)
    other_name = product_title(product) if prefer_arabic else name_ar
    secondary_name = f"\n<i>{escaped(other_name)}</i>" if other_name and other_name != title else ""
    image_url = ""
    if product_image_overrides is not None:
        image_override = product_image_overrides.find_one({"_id": product_id}, {"imageUrl": 1}) or {}
        image_url = product_image_url({"image_url": image_override.get("imageUrl", "")})
    image_url = image_url or product.get("image_url", "")
    brand_image = product_brand_image(product)
    description = product_description(product, prefer_arabic)
    if len(description) > 600:
        description = description[:597].rsplit(" ", 1)[0].rstrip() + "..."
    text = (
        f"<b>{escaped(title)}</b>{secondary_name}\n\n"
        f"{escaped(description)}\n\n"
        f"<b>Price:</b> {product_retail_price(product)}\n"
        f"<b>Availability:</b> {escaped(read_stock(product))}\n"
        f"<b>Delivery:</b> {delivery}"
    )
    keyboard = types.InlineKeyboardMarkup()
    if is_in_stock(product) and not CATALOGUE_ONLY:
        keyboard.add(types.InlineKeyboardButton("Review order", callback_data=f"confirm:{product_id}:{page}"[:64]))
    elif not is_in_stock(product):
        text += "\n\n<b>Currently out of stock.</b>"
    keyboard.add(types.InlineKeyboardButton("‹ Back to products", callback_data=f"products:{page}"))
    for source in dict.fromkeys((image_url, brand_image, PRODUCT_IMAGES / "riel-emblem-logo.webp")):
        if not source:
            continue
        try:
            with (telegram_photo(source) if isinstance(source, Path) else nullcontext(source)) as photo:
                bot.send_photo(chat_id, photo, caption=text, reply_markup=keyboard)
            if message_id is not None:
                try:
                    bot.delete_message(chat_id, message_id)
                except telebot.apihelper.ApiTelegramException:
                    log.info("Could not remove previous product message after photo update")
            return True
        except (OSError, telebot.apihelper.ApiTelegramException) as exc:
            log.info("Product image could not be sent (%s)", type(exc).__name__)
    edit_or_send(chat_id, message_id, text, keyboard)
    return True


def product_keyboard(items: list[dict[str, Any]], page: int = 0) -> types.InlineKeyboardMarkup:
    keyboard = types.InlineKeyboardMarkup(row_width=1)
    start = page * PRODUCTS_PER_PAGE
    for number, item in enumerate(items[start:start + PRODUCTS_PER_PAGE], start=1):
        delivery = "Manual" if item.get("is_manual") else "Instant"
        suffix = f" | {delivery} | {product_retail_price(item)}"
        prefix = f"{number}. "
        label = prefix + product_title(item)[:64 - len(prefix) - len(suffix)] + suffix
        keyboard.add(types.InlineKeyboardButton(label, callback_data=f"product:{item['product_id']}:{page}"[:64]))
    nav: list[types.InlineKeyboardButton] = []
    if page > 0:
        nav.append(types.InlineKeyboardButton("Previous", callback_data=f"products:{page - 1}"))
    if start + PRODUCTS_PER_PAGE < len(items):
        nav.append(types.InlineKeyboardButton("Next", callback_data=f"products:{page + 1}"))
    if nav:
        keyboard.row(*nav)
    return keyboard


def product_logo_panel(items: list[dict[str, Any]]) -> BytesIO:
    columns, tile, gap, padding = 4, 136, 12, 14
    rows = math.ceil(len(items) / columns)
    panel = Image.new("RGB", (
        columns * tile + (columns - 1) * gap + 2 * padding,
        rows * tile + (rows - 1) * gap + 2 * padding,
    ), "#15111e")
    draw = ImageDraw.Draw(panel)
    number_font = ImageFont.load_default(size=18)
    for index, item in enumerate(items):
        y, x = divmod(index, columns)
        left = padding + x * (tile + gap)
        top = padding + y * (tile + gap)
        draw.rounded_rectangle((left, top, left + tile, top + tile), radius=17, fill="#fffaf1")
        with Image.open(product_brand_image(item)) as logo:
            artwork = ImageOps.contain(logo.convert("RGBA"), (92, 78), Image.Resampling.LANCZOS)
        panel.paste(artwork, (left + (tile - artwork.width) // 2, top + 12 + (78 - artwork.height) // 2), artwork)
        center = left + tile // 2
        draw.ellipse((center - 15, top + 96, center + 15, top + 126), fill="#322743")
        draw.text((center, top + 111), str(index + 1), font=number_font, fill="white", anchor="mm")
    photo = BytesIO()
    panel.save(photo, format="PNG")
    photo.seek(0)
    photo.name = "larastock-products.png"
    return photo


def show_products(chat_id: int, page: int = 0, message_id: int | None = None,
                  photo_message: bool = False) -> None:
    try:
        refresh_products()
    except ProviderError as exc:
        if products.count_documents({}) == 0:
            log.warning("Could not load Telegram product catalogue: %s", type(exc).__name__)
            text = "<b>Shop is temporarily unavailable.</b>\nPlease try again in a few minutes."
            if message_id and not photo_message:
                edit_or_send(chat_id, message_id, text)
            elif photo_message and message_id:
                replace_photo_message(chat_id, message_id, text)
            else:
                bot.send_message(chat_id, text)
            return
        log.info("Using last cached catalogue after supplier refresh failure")
    items = list(products.find({}).sort("name_en", ASCENDING))
    if not items:
        text = "No products are available right now."
        if message_id and not photo_message:
            edit_or_send(chat_id, message_id, text)
        elif photo_message and message_id:
            replace_photo_message(chat_id, message_id, text)
        else:
            bot.send_message(chat_id, text)
        return
    page = min(max(page, 0), (len(items) - 1) // PRODUCTS_PER_PAGE)
    markup = product_keyboard(items, page)
    start = page * PRODUCTS_PER_PAGE
    text = "<b>Available products</b>\nChoose a numbered product below to see its price, stock, and delivery method."
    try:
        with product_logo_panel(items[start:start + PRODUCTS_PER_PAGE]) as photo:
            bot.send_photo(chat_id, photo, caption=text, reply_markup=markup)
    except (OSError, telebot.apihelper.ApiTelegramException) as exc:
        log.info("Could not show Telegram catalogue logos (%s)", type(exc).__name__)
    else:
        if message_id is not None:
            try:
                bot.delete_message(chat_id, message_id)
            except telebot.apihelper.ApiTelegramException:
                log.info("Could not remove previous Telegram catalogue message")
        return
    if message_id and not photo_message:
        edit_or_send(chat_id, message_id, text, markup)
    elif photo_message and message_id:
        replace_photo_message(chat_id, message_id, text, markup)
    else:
        bot.send_message(chat_id, text, reply_markup=markup)


@bot.message_handler(commands=["start"])
def start(message: types.Message) -> None:
    welcome = (
        "<b>Riel Topup</b>\nTap Shop for LaraStock products or Game Top-Up to recharge a game."
        if CATALOGUE_ONLY else
        "<b>Welcome to SakSuuu Store</b>\nBrowse products, review the price, and confirm before placing an order. Delivery codes are sent here when ready."
    )
    bot.send_message(
        message.chat.id,
        welcome,
        reply_markup=main_keyboard(message.from_user.id),
    )
    # Product pages link to Telegram with a URL-safe base64 product ID payload.
    parts = (message.text or "").split(maxsplit=1)
    payload = parts[1] if len(parts) > 1 else ""
    if payload.startswith("product_"):
        try:
            encoded_id = payload.removeprefix("product_")
            product_id = base64.urlsafe_b64decode(encoded_id + "=" * (-len(encoded_id) % 4)).decode("utf-8")
            if product_id and len(product_id) <= 128:
                try:
                    refresh_products()
                except ProviderError:
                    log.info("Using cached catalogue for Telegram product deep link")
                if not show_product(message.chat.id, product_id, language_code=message.from_user.language_code or ""):
                    bot.send_message(message.chat.id, "That product is no longer available. Tap Shop to browse current products.")
        except (binascii.Error, UnicodeDecodeError, ValueError):
            bot.send_message(message.chat.id, "That product link has expired. Tap Shop to browse current products.")


@bot.message_handler(commands=["help"])
def help_command(message: types.Message) -> None:
    if CATALOGUE_ONLY:
        bot.send_message(message.chat.id, "Tap Shop to see LaraStock products or Game Top-Up to choose a game and pay on Riel Topup.", reply_markup=main_keyboard(message.from_user.id))
        return
    bot.send_message(
        message.chat.id,
        "<b>How ordering works</b>\n1. Open Shop and choose a product.\n2. Review the price and confirm the order.\n3. Delivery codes are sent here when the supplier provides them.\n\nThis bot does not collect customer payments. Confirm an order only when you are ready to place it with the supplier.",
        reply_markup=main_keyboard(message.from_user.id),
    )


@bot.message_handler(func=lambda message: message.text == SHOP_BUTTON)
def products_button(message: types.Message) -> None:
    show_products(message.chat.id)


@bot.message_handler(commands=["topup"])
@bot.message_handler(func=lambda message: message.text == TOPUP_BUTTON)
def topup(message: types.Message) -> None:
    keyboard = types.InlineKeyboardMarkup()
    button = (
        types.InlineKeyboardButton("Choose a game", web_app=types.WebAppInfo(TOPUP_URL))
        if message.chat.type == "private" else
        types.InlineKeyboardButton("Choose a game", url=TOPUP_URL)
    )
    keyboard.add(button)
    bot.send_message(
        message.chat.id,
        "<b>Game Top-Up</b>\nChoose your game and package, then pay through Riel Topup.",
        reply_markup=keyboard,
    )


@bot.message_handler(commands=["shop", "products", "product"])
def products_command(message: types.Message) -> None:
    show_products(message.chat.id)


@bot.message_handler(func=lambda message: message.text == HELP_BUTTON)
def help_button(message: types.Message) -> None:
    help_command(message)


@bot.message_handler(func=lambda message: message.text == BALANCE_BUTTON)
def balance_button(message: types.Message) -> None:
    if not is_admin(message.from_user.id):
        bot.send_message(message.chat.id, "Customer wallet balances are not available in this bot yet.")
        return
    try:
        data = api_request("GET", "/balance")
        balance = data.get("balance", data.get("remaining_balance", data.get("your_balance")))
        balance_snapshots.insert_one({"balance": balance, "captured_at": datetime.now(timezone.utc)})
        bot.send_message(message.chat.id, f"<b>Supplier balance:</b> {escaped(balance if balance is not None else data)}")
    except ProviderError as exc:
        bot.send_message(message.chat.id, f"Could not fetch supplier balance: {escaped(exc)}")


@bot.callback_query_handler(func=lambda call: call.data and call.data.startswith("products:"))
def products_page(call: types.CallbackQuery) -> None:
    try:
        page = max(0, int(call.data.split(":", 1)[1]))
        bot.answer_callback_query(call.id)
        show_products(call.message.chat.id, page, call.message.message_id, call.message.content_type == "photo")
    except (ValueError, telebot.apihelper.ApiTelegramException) as exc:
        log.warning("Could not open Telegram product page: %s", type(exc).__name__)
        try:
            bot.answer_callback_query(call.id, "Couldn't open that page. Please try again.", show_alert=True)
        except telebot.apihelper.ApiTelegramException:
            pass


@bot.callback_query_handler(func=lambda call: call.data and call.data.startswith("product:"))
def select_product(call: types.CallbackQuery) -> None:
    try:
        parts = call.data.split(":", 2)
        product_id = parts[1]
        page = max(0, int(parts[2])) if len(parts) > 2 else 0
        if not show_product(
            call.message.chat.id,
            product_id,
            page,
            call.message.message_id,
            str(getattr(call.from_user, "language_code", "") or ""),
        ):
            bot.answer_callback_query(call.id, "This product is no longer available. Open Shop to refresh the list.", show_alert=True)
            return
        bot.answer_callback_query(call.id)
    except (ValueError, telebot.apihelper.ApiTelegramException) as exc:
        log.warning("Could not show Telegram product details: %s", type(exc).__name__)
        try:
            bot.answer_callback_query(call.id, "Couldn't load product details. Please try again.", show_alert=True)
        except telebot.apihelper.ApiTelegramException:
            pass


@bot.callback_query_handler(func=lambda call: call.data and call.data.startswith("confirm:"))
def confirm_purchase(call: types.CallbackQuery) -> None:
    if CATALOGUE_ONLY:
        bot.answer_callback_query(call.id, "This bot is set up for product browsing.", show_alert=True)
        return
    parts = call.data.split(":", 2)
    product_id = parts[1]
    page = max(0, int(parts[2])) if len(parts) > 2 else 0
    product = products.find_one({"product_id": product_id})
    if not product or not is_in_stock(product):
        bot.answer_callback_query(call.id, "This product is no longer available.", show_alert=True)
        return
    delivery = "Manual" if product.get("is_manual") else "Instant"
    text = (
        "<b>Review your order</b>\n"
        f"Product: {escaped(product_title(product))}\n"
        f"Price: <b>{product_retail_price(product)}</b>\n"
        f"Delivery: {delivery}\n\n"
        "Confirm to place this order with the supplier. This bot does not collect customer payment."
    )
    keyboard = types.InlineKeyboardMarkup()
    keyboard.row(
        types.InlineKeyboardButton("Confirm order", callback_data=f"checkout:{product_id}"[:64]),
    )
    keyboard.add(types.InlineKeyboardButton("‹ Back to product", callback_data=f"product:{product_id}:{page}"[:64]))
    bot.answer_callback_query(call.id)
    edit_or_send(call.message.chat.id, call.message.message_id, text, keyboard, call.message.content_type == "photo")


def buyer_info(user: types.User) -> str:
    if user.username:
        return f"@{user.username}"
    name = " ".join(filter(None, [user.first_name, user.last_name])).strip()
    return name or str(user.id)


def save_order(order: dict[str, Any]) -> None:
    try:
        orders.insert_one(order)
    except DuplicateKeyError:
        pass


def notify_admins(text: str) -> None:
    for admin_id in ADMIN_IDS:
        try:
            bot.send_message(admin_id, text)
        except telebot.apihelper.ApiTelegramException:
            log.warning("Could not notify configured admin %s", admin_id)


@bot.callback_query_handler(func=lambda call: call.data and call.data.startswith("checkout:"))
def buy_product(call: types.CallbackQuery) -> None:
    if CATALOGUE_ONLY:
        bot.answer_callback_query(call.id, "This bot is set up for product browsing.", show_alert=True)
        return
    product_id = call.data.split(":", 1)[1]
    key = (call.from_user.id, product_id)
    with purchase_locks_guard:
        lock = purchase_locks.setdefault(key, threading.Lock())
    if not lock.acquire(blocking=False):
        bot.answer_callback_query(call.id, "Your purchase is being processed.")
        return
    try:
        try:
            processed_callbacks.insert_one({
                "callback_id": call.id,
                "telegram_user_id": call.from_user.id,
                "product_id": product_id,
                "status": "processing",
                "created_at": datetime.now(timezone.utc),
            })
        except DuplicateKeyError:
            bot.answer_callback_query(call.id, "This purchase request was already processed.", show_alert=True)
            return
        bot.answer_callback_query(call.id, "Placing your order…")
        edit_or_send(
            call.message.chat.id,
            call.message.message_id,
            "<b>Placing your order…</b>\nPlease wait while I confirm it with the supplier.",
            photo_message=call.message.content_type == "photo",
        )
        # Re-fetch before purchase to reduce stale-stock buys. The provider remains
        # authoritative if another customer buys the last unit at the same time.
        refresh_products()
        product = products.find_one({"product_id": product_id})
        if not product or not is_in_stock(product):
            edit_or_send(
                call.message.chat.id,
                call.message.message_id,
                "<b>Sorry, this product just went out of stock.</b>\nChoose another product from Shop.",
                photo_message=call.message.content_type == "photo",
            )
            return
        user_info = buyer_info(call.from_user)
        try:
            result = api_request("POST", "/purchase", body={
                "product_id": product_id,
                "qty": 1,
                "buyer_info": user_info,
            })
        except ProviderError as exc:
            processed_callbacks.update_one({"callback_id": call.id}, {"$set": {"status": "failed", "updated_at": datetime.now(timezone.utc)}})
            edit_or_send(
                call.message.chat.id,
                call.message.message_id,
                f"<b>Order not placed.</b>\n{escaped(customer_provider_message(exc))}",
                photo_message=call.message.content_type == "photo",
            )
            return

        nested_result = result.get("order") if isinstance(result.get("order"), dict) else {}
        codes = extract_codes(result)
        result_status = str(result.get("status") or nested_result.get("status") or "")
        manual = not codes and (product.get("is_manual") is True or result_status == "pending_manual")
        provider_order_id = str(result.get("order_id") or nested_result.get("order_id") or nested_result.get("id") or "")
        status = "completed" if codes else ("pending_manual" if manual else "pending_delivery")
        order = {
            "telegram_user_id": call.from_user.id,
            "username": call.from_user.username,
            "buyer_info": user_info,
            "product_id": product_id,
            "product_name": product_title(product),
            "quantity": 1,
            "total_price": result.get("total_price", product["your_price"]),
            "status": status,
            "codes": codes,
            "delivered_notified": False,
            "created_at": datetime.now(timezone.utc),
            "updated_at": datetime.now(timezone.utc),
        }
        if provider_order_id:
            order["provider_order_id"] = provider_order_id
        save_order(order)
        processed_callbacks.update_one({"callback_id": call.id}, {"$set": {"status": "completed", "updated_at": datetime.now(timezone.utc)}})
        if result.get("new_balance") is not None:
            balance_snapshots.insert_one({"balance": result["new_balance"], "captured_at": datetime.now(timezone.utc), "source": "purchase"})

        if codes:
            rendered_codes = "\n".join(f"<code>{escaped(code)}</code>" for code in codes)
            customer_text = f"<b>Purchase complete.</b>\nYour code(s):\n{rendered_codes}"
        elif manual:
            customer_text = "<b>Order received.</b> The supplier is preparing it. I’ll send your codes here when they’re ready."
        else:
            customer_text = "<b>Order received.</b> I’m checking with the supplier and will send your codes here automatically when they’re ready."
        edit_or_send(
            call.message.chat.id,
            call.message.message_id,
            "<b>Order placed.</b> Delivery details are in the message below.",
            photo_message=call.message.content_type == "photo",
        )
        try:
            bot.send_message(call.message.chat.id, customer_text)
            if codes:
                orders.update_one({"telegram_user_id": call.from_user.id, "product_id": product_id, "created_at": order["created_at"]}, {"$set": {"delivered_notified": True}})
        except telebot.apihelper.ApiTelegramException:
            log.warning("Could not send purchase result to Telegram user %s", call.from_user.id)

        admin_text = (
            f"<b>New supplier order</b>\nProduct: {escaped(product_title(product))}\n"
            f"Buyer: {escaped(user_info)} (ID {call.from_user.id})\n"
            f"Quantity: 1\nTotal: {format_price(order['total_price'])}\n"
            f"Status: {escaped(status)}"
            + (f"\nOrder ID: <code>{escaped(provider_order_id)}</code>" if provider_order_id else "")
        )
        notify_admins(admin_text)
        try:
            refresh_products()
        except ProviderError:
            log.info("Catalogue refresh after purchase failed")
    except ProviderError as exc:
        log.warning("Telegram purchase failed for product %s: %s", product_id, type(exc).__name__)
        processed_callbacks.update_one(
            {"callback_id": call.id},
            {"$set": {"status": "failed", "updated_at": datetime.now(timezone.utc)}},
        )
        edit_or_send(
            call.message.chat.id,
            call.message.message_id,
            f"<b>Order not placed.</b>\n{escaped(customer_provider_message(exc))}",
            photo_message=call.message.content_type == "photo",
        )
    finally:
        lock.release()


def poll_changes() -> int:
    state = settings.find_one({"_id": "sync_state"}) or {}
    cursor = state.get("cursor", 0)
    data = api_request("GET", "/changes", params={"since": cursor})
    changed_events = data.get("events", [])
    if not isinstance(changed_events, list):
        raise ProviderError("Supplier changes response is malformed.")
    now = datetime.now(timezone.utc)
    for event in changed_events:
        if not isinstance(event, dict):
            continue
        event_id = str(event.get("event_id") or event.get("id") or "")
        if event_id:
            events.update_one(
                {"event_id": event_id},
                {"$setOnInsert": {"event_id": event_id, "event": event, "received_at": now}},
                upsert=True,
            )
    if changed_events:
        # Do not advance the cursor unless the local catalogue refresh also worked;
        # otherwise a temporary API failure could permanently skip these events.
        refresh_products()
    next_cursor = data.get("cursor", cursor)
    settings.update_one(
        {"_id": "sync_state"},
        {"$set": {"cursor": next_cursor, "last_changes_at": now}},
        upsert=True,
    )
    return len(changed_events)


def check_pending_orders() -> int:
    pending = list(orders.find({
        "delivered_notified": {"$ne": True},
        "$or": [
            {"status": {"$in": ["pending_manual", "pending_delivery", "completed"]}, "provider_order_id": {"$type": "string", "$ne": ""}},
            {"codes": {"$type": "array", "$ne": []}},
        ],
    }).sort("created_at", ASCENDING).limit(100))
    delivered = 0
    for order in pending:
        codes = [str(code).strip() for code in order.get("codes", []) if code is not None and str(code).strip()]
        if not codes and not order.get("provider_order_id"):
            continue
        try:
            if not codes:
                order_id = requests.utils.quote(order["provider_order_id"], safe="")
                data = api_request("GET", f"/order/{order_id}")
                codes = extract_codes(data)
                if not codes:
                    continue
                orders.update_one({"_id": order["_id"]}, {"$set": {
                    "status": "completed",
                    "codes": codes,
                    "updated_at": datetime.now(timezone.utc),
                }})

            text = "<b>Your order is ready.</b>\n" + "\n".join(f"<code>{escaped(code)}</code>" for code in codes)
            bot.send_message(order["telegram_user_id"], text)
            orders.update_one({"_id": order["_id"]}, {"$set": {
                "status": "completed",
                "codes": codes,
                "delivered_notified": True,
                "updated_at": datetime.now(timezone.utc),
            }})
            delivered += 1
        except ProviderError as exc:
            log.warning("Could not check supplier order %s: %s", order.get("provider_order_id", "unknown"), exc)
        except telebot.apihelper.ApiTelegramException:
            log.warning("Could not deliver completed order %s to Telegram user", order["_id"])
    return delivered


def sync_once() -> tuple[int, int]:
    changed = poll_changes()
    completed = check_pending_orders()
    return changed, completed


def background_sync() -> None:
    while True:
        try:
            changed, completed = sync_once()
            if changed or completed:
                log.info("Provider sync: %s change(s), %s completed manual order(s)", changed, completed)
        except Exception as exc:  # Keep the bot running through temporary upstream/database errors.
            log.warning("Background provider sync failed: %s", type(exc).__name__)
        time.sleep(SYNC_INTERVAL)


@bot.message_handler(commands=["sync"])
def sync_command(message: types.Message) -> None:
    if not is_admin(message.from_user.id):
        bot.reply_to(message, "This command is for admins only.")
        return
    try:
        changed, completed = sync_once()
        total = refresh_products()
        bot.reply_to(message, f"<b>Sync complete.</b>\nEvents: {changed}\nManual orders completed: {completed}\nCached products: {total}")
    except ProviderError as exc:
        bot.reply_to(message, f"Sync failed: {escaped(exc)}")


@bot.message_handler(commands=["orders"])
def orders_command(message: types.Message) -> None:
    if not is_admin(message.from_user.id):
        bot.reply_to(message, "This command is for admins only.")
        return
    try:
        data = api_request("GET", "/orders")
    except ProviderError as exc:
        bot.reply_to(message, f"Could not fetch supplier orders: {escaped(exc)}")
        return
    rows = data.get("orders", [])
    if not isinstance(rows, list) or not rows:
        bot.reply_to(message, "No recent supplier orders.")
        return
    lines = ["<b>Recent supplier orders</b>"]
    for row in rows[:20]:
        if isinstance(row, dict):
            lines.append(f"• <code>{escaped(row.get('id', row.get('order_id', '?')))}</code> — {escaped(row.get('status', 'unknown'))}")
    bot.reply_to(message, "\n".join(lines))


@bot.message_handler(func=lambda message: True, content_types=["text"])
def help_message(message: types.Message) -> None:
    bot.send_message(
        message.chat.id,
        "Choose Shop to browse products, or Help to learn how ordering works.",
        reply_markup=main_keyboard(message.from_user.id),
    )


def main() -> None:
    mongo.admin.command("ping")
    try:
        webhook = bot.get_webhook_info()
    except requests.RequestException as exc:
        raise RuntimeError(
            f"Could not reach the Telegram API while checking webhook status ({type(exc).__name__})."
        ) from None
    if webhook.url:
        raise RuntimeError(
            "This store bot has a Telegram webhook configured, so long polling cannot start. "
            "Use a separate token for the website customer bot, or review the existing webhook "
            "before changing it. The bot will not remove a webhook automatically."
        )
    initialize_connection()
    try:
        refresh_products()
    except ProviderError as exc:
        log.warning("Initial product sync failed: %s", escaped(exc))
    threading.Thread(target=background_sync, name="provider-sync", daemon=True).start()
    log.info("Telegram store bot started")
    bot.infinity_polling(skip_pending=True, allowed_updates=["message", "callback_query"])


if __name__ == "__main__":
    main()
