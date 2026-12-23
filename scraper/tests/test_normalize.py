"""Unit tests for Czech/Latin diacritic normalization, nicknames, slugs, and ambiguity detection."""

from scraper.normalize import (
    clean_display_name,
    detect_ambiguities,
    is_placeholder_speaker,
    normalize_name,
    pick_best_display_name,
    slugify_name,
)


def test_czech_diacritics_full_alphabet():
    # Every Czech diacritic character (lower + upper)
    raw = "Příliš žluťoučký kůň úpěl ďábelské ódy ČŠŘŽĚÁÍÉÓÚŮÝĎŤŇ"
    assert normalize_name(raw) == "prilis zlutoucky kun upel dabelske ody csrzeaieouuydtn"


def test_czech_debater_names_and_slugs():
    assert normalize_name("Kryštof Olša") == "krystof olsa"
    assert normalize_name("Krystof Olsa") == "krystof olsa"
    assert slugify_name("Kryštof Olša") == "krystof-olsa"

    assert normalize_name("Julie Domanská") == "julie domanska"
    assert slugify_name("Julie Domanská") == "julie-domanska"

    assert normalize_name("Kristián Čech") == "kristian cech"
    assert normalize_name("Petr Kosička") == "petr kosicka"
    assert normalize_name("Barbora Votlučková") == "barbora votluckova"


def test_non_decomposing_regional_characters():
    # Serbian/Croatian đ, Polish ł, German ß, Nordic ø
    assert normalize_name("Janko Đorđević") == "janko dordevic"
    assert normalize_name("Mikołaj Jabłoński") == "mikolaj jablonski"
    assert normalize_name("Pavle Antonijević") == "pavle antonijevic"
    assert normalize_name("Vasilije Milačić") == "vasilije milacic"
    assert normalize_name("Søren Weiß") == "soren weiss"


def test_nickname_stripping_and_whitespace_collapsing():
    assert clean_display_name('František "Nuance" Jemelka') == "František Jemelka"
    assert normalize_name('František "Nuance" Jemelka') == "frantisek jemelka"

    assert clean_display_name('Martin "Kapitán" Šnejdar') == "Martin Šnejdar"
    assert normalize_name('Martin „Kapitán“ Šnejdar') == "martin snejdar"

    assert clean_display_name("Vít 'Vrtulák' Pospíšil  ") == "Vít Pospíšil"
    assert normalize_name("Kristýna   Sojková ") == "kristyna sojkova"

    # Apostrophes inside Irish/Italian surnames must NOT be stripped
    assert clean_display_name("Liam O'Brien") == "Liam O'Brien"
    assert normalize_name("Liam O'Brien") == "liam o brien"

    # Tabbycat ESL/category trailing footnote markers must be stripped
    assert clean_display_name("Petr Kosička*") == "Petr Kosička"
    assert clean_display_name("Kryštof Olša * ") == "Kryštof Olša"
    assert clean_display_name("Julie Domanská†‡") == "Julie Domanská"
    assert pick_best_display_name(["Petr Kosička*", "Petr Kosicka"]) == "Petr Kosička"


def test_pick_best_display_name_prefers_diacritics_and_mixed_case():
    variants = ["Krystof Olsa", "KRYŠTOF OLŠA", "Kryštof Olša", "krystof olsa"]
    assert pick_best_display_name(variants) == "Kryštof Olša"

    # Quoted nicknames are stripped cleanly while keeping diacritics
    variants_nick = ['František "Nuance" Jemelka', "Frantisek Jemelka"]
    assert pick_best_display_name(variants_nick) == "František Jemelka"


def test_detect_ambiguities_logs_single_comma_reversed_and_middle():
    raw_names_by_key = {
        "ziyad": {"Ziyad"},
        "lai kit pong moses": {"LAI, Kit Pong Moses"},
        "jan novak": {"Jan Novák"},
        "novak jan": {"Novák Jan"},
        "anna bagarova": {"Anna Bagárová"},
        "anna marie bagarova": {"Anna Marie Bagárová"},
    }
    sources_by_key = {k: {"greybox"} for k in raw_names_by_key}
    warnings = detect_ambiguities(raw_names_by_key, sources_by_key)

    joined = "\n".join(warnings)
    assert "[SINGLE_TOKEN]" in joined
    assert "[COMMA_FORMAT]" in joined
    assert "[REVERSED_ORDER]" in joined
    assert "[PARTIAL_MIDDLE_NAME]" in joined


def test_is_placeholder_speaker_catches_tabbycat_swings_and_preserves_real_names():
    for fake in ("Speaker 1", "Speaker 2", "Swing speaker 1", "Swing speaker 2", "Swing", "Anonymous", "Iron Person"):
        assert is_placeholder_speaker(fake) is True
    for real in ("Kryštof Olša", "Aatish Joshi", "Guy Wolf", "Ziyad"):
        assert is_placeholder_speaker(real) is False
