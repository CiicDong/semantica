"""Shared .env settings reach the native CLI and extraction providers."""

import json
import os
from unittest.mock import MagicMock

import pytest
from click.testing import CliRunner

from semantica.semantic_extract.config import Config, config


@pytest.fixture(autouse=True)
def isolated_configuration(monkeypatch, tmp_path):
    for key in list(os.environ):
        if key.startswith("SEMANTICA_LLM_") or key == "SEMANTICA_ENV_FILE":
            monkeypatch.delenv(key)
        elif key.startswith(("OPENAI_", "DEEPSEEK_", "OLLAMA_", "GROQ_", "GEMINI_", "ANTHROPIC_", "NOVITA_")):
            monkeypatch.delenv(key)
    monkeypatch.chdir(tmp_path)
    (tmp_path / ".env").write_text("", encoding="utf-8")
    monkeypatch.setattr(config, "_configs", {})


def write_settings(tmp_path, **values):
    (tmp_path / ".env").write_text(
        "\n".join(f"{key}={value}" for key, value in values.items()), encoding="utf-8"
    )


def test_unconfigured_defaults_remain_unchanged():
    assert Config().get_llm_config() == {"provider": "openai"}


def test_discovers_parent_dotenv_and_accepts_windows_bom(monkeypatch, tmp_path):
    (tmp_path / ".env").write_text(
        "SEMANTICA_LLM_PROVIDER=deepseek\n"
        "SEMANTICA_LLM_MODEL=training-model\n"
        "SEMANTICA_LLM_API_KEY=file-key\n",
        encoding="utf-8-sig",
    )
    nested = tmp_path / "scripts"
    nested.mkdir()
    monkeypatch.chdir(nested)
    before = dict(os.environ)
    assert Config().get_llm_config() == {
        "provider": "deepseek", "model": "training-model", "api_key": "file-key"
    }
    assert dict(os.environ) == before


def test_nearest_dotenv_wins(monkeypatch, tmp_path):
    write_settings(tmp_path, SEMANTICA_LLM_PROVIDER="deepseek")
    nested = tmp_path / "nested"
    nested.mkdir()
    write_settings(nested, SEMANTICA_LLM_PROVIDER="ollama", SEMANTICA_LLM_MODEL="local-model")
    monkeypatch.chdir(nested)
    assert Config().get_llm_config() == {"provider": "ollama", "model": "local-model"}


@pytest.mark.parametrize("field", ["model", "api_key", "base_url"])
def test_process_environment_overrides_dotenv_fields(field, monkeypatch, tmp_path):
    key = f"SEMANTICA_LLM_{field.upper()}"
    write_settings(tmp_path, SEMANTICA_LLM_PROVIDER="openai", **{key: "from-file"})
    monkeypatch.setenv(key, "from-process")
    assert Config().get_llm_config()[field] == "from-process"


def test_explicit_arguments_override_shared_defaults(monkeypatch, tmp_path):
    write_settings(tmp_path, SEMANTICA_LLM_PROVIDER="openai", SEMANTICA_LLM_MODEL="file-model")
    monkeypatch.setenv("SEMANTICA_LLM_MODEL", "process-model")
    assert Config().get_llm_config(
        provider="ollama", model="explicit-model", api_key="explicit-key", base_url="http://localhost:11434"
    ) == {
        "provider": "ollama", "model": "explicit-model", "api_key": "explicit-key",
        "base_url": "http://localhost:11434",
    }


def test_existing_provider_key_overrides_file_key(monkeypatch, tmp_path):
    write_settings(tmp_path, SEMANTICA_LLM_PROVIDER="deepseek", SEMANTICA_LLM_API_KEY="file-key")
    monkeypatch.setenv("DEEPSEEK_API_KEY", "process-key")
    assert Config().get_api_key("deepseek") == "process-key"


@pytest.mark.parametrize("override", ["argument", "environment"])
def test_provider_switch_does_not_reuse_another_providers_defaults(override, monkeypatch, tmp_path):
    write_settings(
        tmp_path, SEMANTICA_LLM_PROVIDER="deepseek", SEMANTICA_LLM_MODEL="deepseek-only",
        SEMANTICA_LLM_API_KEY="deepseek-secret", SEMANTICA_LLM_BASE_URL="https://deepseek.example/v1",
    )
    monkeypatch.setenv("OPENAI_API_KEY", "openai-secret")
    arguments = {"provider": "openai"} if override == "argument" else {}
    if override == "environment":
        monkeypatch.setenv("SEMANTICA_LLM_PROVIDER", "openai")
    assert Config().get_llm_config(**arguments) == {"provider": "openai", "api_key": "openai-secret"}


def test_provider_specific_values_from_dotenv_are_supported(tmp_path):
    write_settings(tmp_path, OLLAMA_MODEL="local-model", OLLAMA_BASE_URL="http://localhost:11434")
    assert Config().get_llm_config(provider="ollama") == {
        "provider": "ollama", "model": "local-model", "base_url": "http://localhost:11434"
    }


def test_programmatic_provider_settings_keep_precedence(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "environment-key")
    configuration = Config()
    configuration.set_provider("openai", api_key="programmatic-key")
    assert configuration.get_api_key("openai") == "programmatic-key"


def test_explicit_env_file_is_supported(monkeypatch, tmp_path):
    selected = tmp_path / "selected.env"
    selected.write_text("SEMANTICA_LLM_PROVIDER=ollama\nSEMANTICA_LLM_MODEL=local-model\n", encoding="utf-8")
    monkeypatch.setenv("SEMANTICA_ENV_FILE", str(selected))
    assert Config().get_llm_config() == {"provider": "ollama", "model": "local-model"}


def test_missing_explicit_env_file_is_reported(monkeypatch, tmp_path):
    monkeypatch.setenv("SEMANTICA_ENV_FILE", str(tmp_path / "missing.env"))
    with pytest.raises(ValueError, match="SEMANTICA_ENV_FILE"):
        Config()


def test_yaml_defaults_and_key_reference(monkeypatch, tmp_path):
    path = tmp_path / "config.yaml"
    path.write_text(
        "llm_provider:\n  name: deepseek\n  model: file-model\n  api_key_env: PRIVATE_MODEL_KEY\n",
        encoding="utf-8",
    )
    monkeypatch.setenv("PRIVATE_MODEL_KEY", "referenced-key")
    monkeypatch.setenv("SEMANTICA_LLM_MODEL", "process-model")
    assert Config(str(path)).get_llm_config() == {
        "provider": "deepseek", "model": "process-model", "api_key": "referenced-key"
    }


@pytest.fixture
def model_calls(monkeypatch):
    from semantica.semantic_extract import methods

    calls = []

    def generate(prompt, schema, **kwargs):
        if schema.__name__ == "EntitiesResponse":
            return schema.model_validate({"entities": [
                {"text": "现场团队", "label": "TEAM", "confidence": 0.99},
                {"text": "健康管理师", "label": "ROLE", "confidence": 0.99},
            ]})
        if schema.__name__ == "RelationsResponse":
            return schema.model_validate({"relations": [
                {"subject": "现场团队", "predicate": "includes", "object": "健康管理师", "confidence": 0.99}
            ]})
        return schema.model_validate({"triplets": [
            {"subject": "现场团队", "predicate": "includes", "object": "健康管理师", "confidence": 0.99}
        ]})

    def create(provider, **kwargs):
        calls.append({"provider": provider, **kwargs})
        fake = MagicMock()
        fake.is_available.return_value = True
        fake.generate_typed.side_effect = generate
        return fake

    methods._result_cache.clear()
    monkeypatch.setattr(methods, "create_provider", create)
    return calls


@pytest.mark.parametrize("kind", ["entities", "relations", "triplets"])
def test_native_python_extractors_use_shared_configuration(kind, tmp_path, model_calls):
    from semantica.semantic_extract import NERExtractor, RelationExtractor, TripletExtractor
    from semantica.semantic_extract.types import Entity

    write_settings(
        tmp_path, SEMANTICA_LLM_PROVIDER="openai", SEMANTICA_LLM_MODEL="shared-model",
        SEMANTICA_LLM_API_KEY="test-key", SEMANTICA_LLM_BASE_URL="https://gateway.example/v1",
    )
    text = "现场团队包含健康管理师。"
    if kind == "entities":
        result = NERExtractor(method="llm").extract(text)
    elif kind == "relations":
        entities = [Entity("现场团队", "TEAM", 0, 4, 0.99), Entity("健康管理师", "ROLE", 6, 11, 0.99)]
        result = RelationExtractor(method="llm").extract(text, entities=entities)
    else:
        result = TripletExtractor(method="llm").extract(text)
    assert result
    assert model_calls
    assert all(call["provider"] == "openai" and call["model"] == "shared-model" for call in model_calls)
    assert all(call["api_key"] == "test-key" and call["base_url"] == "https://gateway.example/v1" for call in model_calls)


def test_direct_llm_method_and_gateway_cache_isolation(monkeypatch, tmp_path, model_calls):
    from semantica.semantic_extract.methods import extract_entities_llm

    write_settings(tmp_path, SEMANTICA_LLM_PROVIDER="openai", SEMANTICA_LLM_MODEL="same-name")
    monkeypatch.setenv("SEMANTICA_LLM_BASE_URL", "https://first.example/v1")
    assert extract_entities_llm("现场团队包含健康管理师。")
    monkeypatch.setenv("SEMANTICA_LLM_BASE_URL", "https://second.example/v1")
    assert extract_entities_llm("现场团队包含健康管理师。")
    assert [call["base_url"] for call in model_calls] == ["https://first.example/v1", "https://second.example/v1"]


def test_provider_factory_uses_shared_defaults(monkeypatch, tmp_path):
    import semantica.semantic_extract.providers as providers

    write_settings(tmp_path, SEMANTICA_LLM_PROVIDER="openai", SEMANTICA_LLM_MODEL="shared-model", SEMANTICA_LLM_API_KEY="test-key")
    constructor = MagicMock()
    monkeypatch.setattr(providers, "OpenAIProvider", constructor)
    providers.create_provider(use_pool=False)
    constructor.assert_called_once_with(model="shared-model", api_key="test-key")


def test_doctor_reads_shared_configuration_without_exposing_keys(monkeypatch, tmp_path):
    from semantica import cli

    secret = "do-not-print-this-key"
    write_settings(
        tmp_path, SEMANTICA_LLM_PROVIDER="deepseek", SEMANTICA_LLM_MODEL="training-model",
        SEMANTICA_LLM_API_KEY=secret,
    )
    monkeypatch.setattr(cli, "default_config_path", lambda: tmp_path / "absent-config.yaml")
    monkeypatch.setattr(cli, "setup_logging", lambda **kwargs: None)
    result = CliRunner().invoke(cli.main, ["--json", "doctor"])
    assert result.exit_code == 0, result.output
    checks = {item["check"]: item for item in json.loads(result.output)}
    assert checks["LLM configuration"]["status"] == "ok"
    assert "deepseek" in checks["LLM configuration"]["note"]
    assert "training-model" in checks["LLM configuration"]["note"]
    assert secret not in result.output and secret[:8] not in result.output


@pytest.mark.parametrize("override", [False, True])
def test_cli_uses_dotenv_and_explicit_overrides(monkeypatch, tmp_path, model_calls, override):
    from semantica import cli

    write_settings(
        tmp_path, SEMANTICA_LLM_PROVIDER="openai", SEMANTICA_LLM_MODEL="shared-model",
        SEMANTICA_LLM_API_KEY="test-key", SEMANTICA_LLM_BASE_URL="https://gateway.example/v1",
    )
    monkeypatch.setattr(cli, "default_config_path", lambda: tmp_path / "absent-config.yaml")
    monkeypatch.setattr(cli, "setup_logging", lambda **kwargs: None)
    arguments = ["--json", "extract", "现场团队包含健康管理师。", "--method", "llm", "--mode", "relations"]
    if override:
        arguments.extend(["--provider", "openai", "--model", "override-model", "--base-url", "https://override.example/v1"])
    result = CliRunner().invoke(cli.main, arguments)
    assert result.exit_code == 0, result.output
    payload = json.loads(result.output)
    assert payload["result"][0]["predicate"] == "includes"
    assert len(model_calls) == 2
    assert all(call["model"] == ("override-model" if override else "shared-model") for call in model_calls)
    assert all(call["base_url"] == ("https://override.example/v1" if override else "https://gateway.example/v1") for call in model_calls)
