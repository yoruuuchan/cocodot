# SPDX-License-Identifier: AGPL-3.0-only
from pathlib import Path
from typing import Annotated
from urllib.parse import urlsplit

from pydantic import Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

MIB = 1024 * 1024
IMAGE_UPLOAD_BYTES = 20 * MIB
GEOJSON_UPLOAD_BYTES = 16 * MIB
MAX_IMAGES = 5
DEFAULT_APP_ORIGINS = ("https://localhost", "capacitor://localhost", "http://localhost")


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="URBEX_", env_file=".env", extra="ignore")

    data_dir: Path = Path("data")
    frontend_dist: Path = Path("frontend/dist")
    public_demo: bool = False
    site_password: SecretStr = SecretStr("")
    session_secret: SecretStr = SecretStr("")
    cookie_secure: bool = True
    web_origin: str = ""
    allowed_app_origins: Annotated[tuple[str, ...], NoDecode] = DEFAULT_APP_ORIGINS
    duplicate_radius_meters: int = Field(default=250, ge=1, le=50_000)
    backup_max_mib: int = Field(default=256, ge=1, le=4096)
    amap_js_key: str = ""
    amap_js_security_code: SecretStr = SecretStr("")
    amap_web_service_key: SecretStr = SecretStr("")
    amap_web_service_private_key: SecretStr = SecretStr("")
    resend_api_key: SecretStr = SecretStr("")
    resend_from: str = ""
    feedback_to: str = ""
    ai_base_url: str = ""
    ai_api_key: SecretStr = SecretStr("")
    ai_model: str = ""

    @field_validator("web_origin")
    @classmethod
    def validate_origin(cls, value: str) -> str:
        if value:
            url = urlsplit(value)
            if (
                url.scheme not in {"http", "https"}
                or not url.hostname
                or value != f"{url.scheme}://{url.netloc}"
                or url.username is not None
            ):
                raise ValueError("Use an HTTP(S) origin without a trailing slash or path")
        return value

    @field_validator("allowed_app_origins", mode="before")
    @classmethod
    def split_app_origins(cls, value: object) -> object:
        if isinstance(value, str):
            return tuple(origin for item in value.split(",") if (origin := item.strip()))
        return value

    @field_validator("allowed_app_origins")
    @classmethod
    def validate_app_origins(cls, origins: tuple[str, ...]) -> tuple[str, ...]:
        for origin in origins:
            url = urlsplit(origin)
            if (
                not url.scheme
                or not url.hostname
                or url.username is not None
                or origin != f"{url.scheme}://{url.netloc}"
                or any(char.isspace() or char in "*\\" for char in origin)
            ):
                raise ValueError("Use explicit app origins without credentials, paths or wildcards")
            _ = url.port
        return origins

    @model_validator(mode="after")
    def validate_keys(self) -> "Settings":
        if (not self.public_demo or self.site_password or self.session_secret) and (
            not 12 <= len(self.site_password) <= 256 or len(self.session_secret) < 32
        ):
            raise ValueError(
                "Password login requires URBEX_SITE_PASSWORD (12 to 256 characters) and "
                "URBEX_SESSION_SECRET (at least 32 characters)"
            )
        if bool(self.amap_js_key) != bool(self.amap_js_security_code.get_secret_value()):
            raise ValueError("Set both URBEX_AMAP_JS_KEY and URBEX_AMAP_JS_SECURITY_CODE")
        return self

    @property
    def backup_max_bytes(self) -> int:
        return self.backup_max_mib * MIB
