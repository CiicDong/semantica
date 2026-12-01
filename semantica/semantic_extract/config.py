"""
Configuration Management Module

This module provides centralized configuration management for semantic extraction,
supporting multiple configuration sources including environment variables, config files,
and programmatic configuration.

Supported Configuration Sources:
    - .env: nearest working-directory ancestor, or SEMANTICA_ENV_FILE
    - Shared LLM defaults: SEMANTICA_LLM_PROVIDER/MODEL/API_KEY/BASE_URL
    - Environment variables: OPENAI_API_KEY, GEMINI_API_KEY, GROQ_API_KEY, NOVITA_API_KEY, etc.
    - Config files: YAML, JSON, TOML formats
    - Programmatic: Python API for setting provider configurations

Algorithms Used:
    - Environment Variable Parsing: OS-level environment variable access
    - YAML Parsing: YAML parser for configuration file loading
    - JSON Parsing: JSON parser for configuration file loading
    - TOML Parsing: TOML parser for configuration file loading
    - Fallback Chain: Priority-based configuration resolution
    - Dictionary Merging: Deep merge algorithms for configuration updates

Key Features:
    - Environment variable support for API keys (OPENAI_API_KEY, GEMINI_API_KEY, etc.)
    - Config file support (YAML, JSON, TOML formats)
    - Programmatic configuration via Python API
    - Provider-specific configuration management
    - Shared defaults from .env, environment, and explicit Python arguments
    - Global config instance for easy access

Main Classes:
    - Config: Main configuration manager class

Example Usage:
    >>> from semantica.semantic_extract.config import config
    >>> api_key = config.get_api_key("openai")
    >>> config.set_provider("openai", api_key="sk-...", model="gpt-4")
    >>> provider_config = config.get_provider_config("gemini")

Author: Semantica Contributors
License: MIT
"""

import os
import multiprocessing
from pathlib import Path
from typing import Dict, Optional, Any

from dotenv import dotenv_values, find_dotenv

from ..utils.logging import get_logger


class Config:
    """Shared extraction configuration from .env, environment, and Python."""

    def __init__(self, config_file: Optional[str] = None):
        """Initialize configuration manager."""
        self.logger = get_logger("config")
        self._configs: Dict[str, Dict] = {}
        # Default optimization settings
        self._configs["optimization"] = {
            "enable_cache": True,
            "cache_size": 1000,
            "cache_ttl": 3600,
            # Cache backend: "memory" (default, in-process) or "sqlite"
            # (persistent, survives restarts). cache_path is the sqlite file
            # location; None lets the caller pick a default.
            "cache_backend": "memory",
            "cache_path": None,
            "max_workers": 8,
            "enable_batching": True,
            "batch_size": 10,
            "max_tokens_per_batch": 2000
        }
        self._load_config_file(config_file)
        self._load_env_vars()

    def get_optimization_config(self) -> Dict:
        """Get optimization configuration."""
        return self._configs.get("optimization", {})


    def _load_config_file(self, config_file: Optional[str]):
        """Load configuration from file."""
        if config_file and Path(config_file).exists():
            try:
                # Support YAML, JSON, TOML
                if config_file.endswith(".yaml") or config_file.endswith(".yml"):
                    import yaml

                    with open(config_file, "r") as f:
                        self._configs.update(yaml.safe_load(f) or {})
                elif config_file.endswith(".json"):
                    import json

                    with open(config_file, "r") as f:
                        self._configs.update(json.load(f) or {})
                elif config_file.endswith(".toml"):
                    # tomllib needs a binary file.
                    import tomllib

                    with open(config_file, "rb") as f:
                        self._configs.update(tomllib.load(f) or {})
            except Exception as e:
                self.logger.warning(f"Failed to load config file {config_file}: {e}")

    def _load_env_vars(self):
        """Load configuration from environment variables."""
        # Read provider credentials at use time so environment changes do not
        # leave stale keys in the process-wide config or the provider pool.
        file_env, process_env = self._environment_layers()
        environment = {**file_env, **process_env}

        # Optimization / cache settings from the environment. This lets users
        # opt into persistent caching without a config file — e.g.
        # SEMANTICA_CACHE_BACKEND=sqlite SEMANTICA_CACHE_PATH=~/.cache/sem.db
        opt = self._configs.setdefault("optimization", {})
        env_str_opts = {
            "SEMANTICA_CACHE_BACKEND": "cache_backend",
            "SEMANTICA_CACHE_PATH": "cache_path",
        }
        for env_key, opt_key in env_str_opts.items():
            val = environment.get(env_key)
            if val:
                opt[opt_key] = val
        env_int_opts = {
            "SEMANTICA_CACHE_TTL": "cache_ttl",
            "SEMANTICA_CACHE_SIZE": "cache_size",
        }
        for env_key, opt_key in env_int_opts.items():
            val = environment.get(env_key)
            if val is not None:
                try:
                    opt[opt_key] = int(val)
                except ValueError:
                    self.logger.warning(f"Ignoring non-integer {env_key}={val!r}")
        enable = environment.get("SEMANTICA_CACHE_ENABLED")
        if enable is not None:
            opt["enable_cache"] = enable.strip().lower() in {"1", "true", "yes", "on"}

    @staticmethod
    def _environment_layers():
        """Read the nearest .env without modifying the process environment."""
        explicit_path = os.getenv("SEMANTICA_ENV_FILE")
        dotenv_path = explicit_path or find_dotenv(usecwd=True)
        if explicit_path and not Path(explicit_path).is_file():
            raise ValueError("SEMANTICA_ENV_FILE does not point to a file")
        values = dotenv_values(dotenv_path, encoding="utf-8-sig") if dotenv_path else {}
        file_env = {key: value for key, value in values.items() if value is not None}
        return file_env, os.environ

    def get_llm_config(
        self,
        provider: Optional[str] = None,
        model: Optional[str] = None,
        api_key: Optional[str] = None,
        base_url: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Resolve shared LLM defaults for extractors and provider creation.

        Explicit arguments win, followed by process environment, .env, and
        configuration-file defaults. set_provider() remains an explicit
        programmatic override. Defaults for a different provider are never
        reused when the caller explicitly selects another provider.
        """
        file_env, process_env = self._environment_layers()
        file_config = self._configs.get("llm_provider") or self._configs.get("llm", {})

        def env_value(*keys):
            for layer in (process_env, file_env):
                for key in keys:
                    value = layer.get(key)
                    if value and value.strip():
                        return value.strip()
            return None

        configured_provider = (
            env_value("SEMANTICA_LLM_PROVIDER")
            or file_config.get("provider")
            or file_config.get("name")
        )
        selected = (provider or configured_provider or "openai").strip()
        provider_config = self._configs.get(selected, {})
        prefix = selected.upper()
        resolved = {"provider": selected}
        file_provider = (
            file_config.get("provider") or file_config.get("name") or configured_provider
        )
        file_defaults_apply = not file_provider or selected.lower() == file_provider.lower()

        for field, explicit in (("model", model), ("api_key", api_key), ("base_url", base_url)):
            environment_value = None
            for layer in (process_env, file_env):
                layer_provider = (
                    layer.get("SEMANTICA_LLM_PROVIDER") or configured_provider or ""
                ).strip()
                keys = []
                if not layer_provider or selected.lower() == layer_provider.lower():
                    keys.append(f"SEMANTICA_LLM_{field.upper()}")
                keys.append(f"{prefix}_{field.upper()}")
                if field == "api_key" and file_defaults_apply and file_config.get("api_key_env"):
                    keys.append(file_config["api_key_env"])
                for key in keys:
                    candidate = layer.get(key)
                    if candidate and candidate.strip():
                        environment_value = candidate.strip()
                        break
                if environment_value:
                    break
            value = (
                explicit
                or provider_config.get(field)
                or environment_value
                or (file_config.get(field) if file_defaults_apply else None)
            )
            if value:
                resolved[field] = value
        return resolved

    def get_env(self, name: str, default: Optional[str] = None) -> Optional[str]:
        """Read a setting from the process environment, then the nearest .env.

        An explicitly empty process variable still overrides the file. This is
        especially important for authentication policy and credential rotation.
        """
        file_env, process_env = self._environment_layers()
        return process_env.get(name, file_env.get(name, default))

    def set_provider(self, name: str, **config):
        """Set provider config programmatically."""
        self._configs[name] = config

    def set_optimization(self, **options):
        """Set optimization/cache config programmatically (e.g. cache_backend,
        cache_path, cache_ttl, cache_size, enable_cache)."""
        self._configs.setdefault("optimization", {}).update(options)

    def get_provider_config(self, name: str) -> Dict:
        """Get provider configuration."""
        if name in self._configs:
            return self._configs[name]

        return {
            key: value
            for key, value in self.get_llm_config(provider=name).items()
            if key != "provider"
        }

    def get_api_key(self, provider: str) -> Optional[str]:
        """Get API key with fallback chain: config -> env -> None."""
        return self.get_llm_config(provider=provider).get("api_key")

    def get(self, key: str, default: Any = None) -> Any:
        """
        Get configuration value by key.
        Searches in top-level configs and optimization settings.
        """
        # 1. Check top-level keys
        if key in self._configs:
            return self._configs[key]
            
        # 2. Check optimization settings (common keys)
        if "optimization" in self._configs and key in self._configs["optimization"]:
            return self._configs["optimization"][key]
            
        # 3. Handle specific mapping for optimization keys
        # Map cache_enabled -> enable_cache if needed
        if key == "cache_enabled":
            return self._configs.get("optimization", {}).get("enable_cache", default)
            
        return default


# Global config instance
config = Config()


def resolve_max_workers(
    explicit: Optional[int] = None,
    local_config: Optional[Dict[str, Any]] = None,
    methods: Optional[Any] = None,
) -> int:
    def to_int(val: Any, default: int) -> int:
        try:
            return int(val)
        except Exception:
            return default

    if isinstance(methods, str):
        normalized_methods = [methods]
    elif isinstance(methods, (list, tuple, set)):
        normalized_methods = [m for m in methods if isinstance(m, str)]
    else:
        normalized_methods = []

    if explicit is not None:
        value = to_int(explicit, 1)
    elif local_config and "max_workers" in local_config:
        value = to_int(local_config.get("max_workers", 1), 1)
    else:
        value = to_int(config.get("max_workers", 5), 5)

    if "ml" in normalized_methods and explicit is None and not (local_config and "max_workers" in local_config):
        value = 1

    if value < 1:
        value = 1

    cpu_count = multiprocessing.cpu_count() or 1
    if value > cpu_count:
        value = cpu_count
    if value > 32:
        value = 32

    return value
