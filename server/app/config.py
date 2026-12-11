from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    database_url: str = "mysql+pymysql://safety_app:change_me_app_password@localhost:3306/safety_monitor"
    jwt_secret: str = "change_me_to_a_long_random_secret"
    jwt_algorithm: str = "HS256"
    jwt_expire_minutes: int = 15
    cookie_name: str = "wsm_session"
    cookie_secure: bool = False
    cors_origins: str = "http://localhost:8080,http://127.0.0.1:8080"

    snapshot_dir: str = "./data/snapshots"
    clip_model: str = "ViT-B-32"
    clip_pretrained: str = "laion2b_s34b_b79k"
    duplicate_sim_threshold: float = 0.95
    duplicate_window_seconds: int = 30
    timestamp_skew_seconds: int = 60
    max_upload_bytes: int = 307200
    max_crop_bytes: int = 102400

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]


settings = Settings()
