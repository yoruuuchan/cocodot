# SPDX-License-Identifier: AGPL-3.0-only
import hashlib
from io import BytesIO
from uuid import UUID, uuid4

from PIL import Image, ImageOps

from .config import MAX_IMAGES
from .errors import ApiError, ErrorCode
from .models import PlaceImage
from .places import get_place_row, image_info
from .storage import Store, now

MAX_EDGE = 2048
MAX_PIXELS = 64_000_000
INPUT_FORMATS = ["JPEG", "PNG", "WEBP", "AVIF"]
HEIF_BRANDS = {b"heic", b"heix", b"hevc", b"hevx", b"mif1", b"msf1"}
AVIF_BRANDS = {b"avif", b"avis"}

try:
    from pillow_heif import register_heif_opener
except ImportError:
    HEIF_ENABLED = False
else:
    register_heif_opener()
    HEIF_ENABLED = True
    INPUT_FORMATS.append("HEIF")


def has_heif_brand(data: bytes) -> bool:
    if len(data) < 16 or data[4:8] != b"ftyp":
        return False
    size = int.from_bytes(data[:4], "big")
    brand_offset = 8
    if size == 1:
        size = int.from_bytes(data[8:16], "big")
        brand_offset = 16
    elif size == 0:
        size = len(data)

    compatible_start = brand_offset + 8
    if not compatible_start <= size <= len(data) or (size - compatible_start) % 4:
        return False
    major_brand = data[brand_offset : brand_offset + 4]
    if major_brand in AVIF_BRANDS:
        return False
    is_heif = major_brand in HEIF_BRANDS
    for offset in range(compatible_start, size, 4):
        brand = data[offset : offset + 4]
        if brand in AVIF_BRANDS:
            return False
        is_heif |= brand in HEIF_BRANDS
    return is_heif


def compress(data: bytes) -> tuple[bytes, int, int]:
    if not HEIF_ENABLED and has_heif_brand(data):
        raise ApiError(
            422, ErrorCode.HEIC_NOT_SUPPORTED, "HEIC image decoding is not enabled on this server"
        )
    try:
        with Image.open(BytesIO(data), formats=INPUT_FORMATS) as source:
            if source.width * source.height > MAX_PIXELS:
                raise ApiError(422, ErrorCode.INVALID_IMAGE, "The image exceeds 64 megapixels")
            oriented = ImageOps.exif_transpose(source)
            oriented.thumbnail((MAX_EDGE, MAX_EDGE), Image.Resampling.LANCZOS)
            has_alpha = "A" in oriented.getbands() or "transparency" in oriented.info
            image = oriented.convert("RGBA" if has_alpha else "RGB")
            image.info.clear()
            output = BytesIO()
            image.save(output, "WEBP", quality=82, method=4)
            return output.getvalue(), image.width, image.height
    except (OSError, ValueError, SyntaxError, Image.DecompressionBombError):
        formats = "JPEG, PNG, WebP, HEIC or AVIF" if HEIF_ENABLED else "JPEG, PNG, WebP or AVIF"
        raise ApiError(422, ErrorCode.INVALID_IMAGE, f"Upload a readable {formats} image") from None


def attach(store: Store, place_id: UUID, payload: bytes) -> PlaceImage:
    with store.connect() as connection:
        get_place_row(connection, place_id)
        check_limit(connection, place_id)
    compressed, width, height = compress(payload)
    key = hashlib.sha256(compressed).hexdigest()
    image_id, timestamp = str(uuid4()), now()
    with store.lock:
        try:
            with store.connect(write=True) as connection:
                get_place_row(connection, place_id)
                position = check_limit(connection, place_id)
                store.put_blob(key, compressed)
                row = connection.execute(
                    """
                    INSERT INTO images (id, place_id, blob_key, position, width, height, byte_size, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING *
                """,
                    (
                        image_id,
                        str(place_id),
                        key,
                        position,
                        width,
                        height,
                        len(compressed),
                        timestamp,
                    ),
                ).fetchone()
                connection.execute(
                    "UPDATE places SET updated_at = ? WHERE id = ?", (timestamp, str(place_id))
                )
        except Exception:
            store.discard_unreferenced({key})
            raise
    return image_info(row)


def check_limit(connection, place_id: UUID) -> int:
    count, max_position = connection.execute(
        "SELECT COUNT(*), COALESCE(MAX(position), -1) FROM images WHERE place_id = ?",
        (str(place_id),),
    ).fetchone()
    if count >= MAX_IMAGES:
        raise ApiError(409, ErrorCode.IMAGE_LIMIT_REACHED, "A place can have up to five images")
    return max_position + 1


def remove(store: Store, place_id: UUID, image_id: UUID) -> None:
    with store.lock:
        with store.connect(write=True) as connection:
            get_place_row(connection, place_id)
            row = connection.execute(
                "DELETE FROM images WHERE id = ? AND place_id = ? RETURNING blob_key",
                (str(image_id), str(place_id)),
            ).fetchone()
            if row is None:
                raise ApiError(404, ErrorCode.NOT_FOUND, "The image does not belong to this place")
            connection.execute(
                "UPDATE places SET updated_at = ? WHERE id = ?", (now(), str(place_id))
            )
        store.discard_unreferenced({row["blob_key"]})


def read(store: Store, image_id: UUID) -> bytes:
    with store.connect() as connection:
        row = connection.execute(
            """
            SELECT i.blob_key FROM images i JOIN places p ON p.id = i.place_id
            WHERE i.id = ? AND p.deleted_at IS NULL
        """,
            (str(image_id),),
        ).fetchone()
        if row is None:
            raise ApiError(404, ErrorCode.NOT_FOUND, "The image does not exist")
        return store.blob_path(row["blob_key"]).read_bytes()
