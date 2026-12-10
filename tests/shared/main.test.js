const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert');
const { loadSourceFile, assertDeepEqual } = require('../setup');

// Load main.js
const main = loadSourceFile('shared/main.js');

describe('Main Settings', () => {
  describe('migrateRevealSettings', () => {
    it('should return empty object when no legacy setting exists', () => {
      const settings = { remove_homepage: true };
      const updates = main.migrateRevealSettings(settings);
      assertDeepEqual(updates, {});
    });

    it('should return empty object for null/undefined settings', () => {
      assertDeepEqual(main.migrateRevealSettings(null), {});
      assertDeepEqual(main.migrateRevealSettings(undefined), {});
    });

    it('should migrate add_reveal_button to all three reveal settings', () => {
      const settings = { add_reveal_button: true };
      const updates = main.migrateRevealSettings(settings);

      assert.strictEqual(updates.add_reveal_homepage, true);
      assert.strictEqual(updates.add_reveal_sidebar, true);
      assert.strictEqual(updates.add_reveal_end_of_video, true);
    });

    it('should migrate false value correctly', () => {
      const settings = { add_reveal_button: false };
      const updates = main.migrateRevealSettings(settings);

      assert.strictEqual(updates.add_reveal_homepage, false);
      assert.strictEqual(updates.add_reveal_sidebar, false);
      assert.strictEqual(updates.add_reveal_end_of_video, false);
    });

    it('should not overwrite existing reveal settings', () => {
      const settings = {
        add_reveal_button: true,
        add_reveal_homepage: false, // Already set - should not be overwritten
      };
      const updates = main.migrateRevealSettings(settings);

      // Should not include homepage since it already exists
      assert.strictEqual('add_reveal_homepage' in updates, false);
      assert.strictEqual(updates.add_reveal_sidebar, true);
      assert.strictEqual(updates.add_reveal_end_of_video, true);
    });

    it('should also update the settings object in place', () => {
      const settings = { add_reveal_button: true };
      main.migrateRevealSettings(settings);

      // The function mutates settings object too
      assert.strictEqual(settings.add_reveal_homepage, true);
      assert.strictEqual(settings.add_reveal_sidebar, true);
      assert.strictEqual(settings.add_reveal_end_of_video, true);
    });
  });

  describe('sectionNameToUrl', () => {
    it('should convert simple section name to URL', () => {
      const url = main.sectionNameToUrl('General');
      assert.strictEqual(url, 'https://lawrencehook.com/rein/features/general/');
    });

    it('should handle spaces by converting to underscores', () => {
      const url = main.sectionNameToUrl('Video Player');
      assert.strictEqual(url, 'https://lawrencehook.com/rein/features/video_player/');
    });

    it('should handle " - " by converting to underscore', () => {
      const url = main.sectionNameToUrl('Video Player - UX');
      assert.strictEqual(url, 'https://lawrencehook.com/rein/features/video_player_ux/');
    });

    it('should handle complex names', () => {
      const url = main.sectionNameToUrl('Left Navigation Bar Sections');
      assert.strictEqual(url, 'https://lawrencehook.com/rein/features/left_navigation_bar_sections/');
    });
  });

  describe('idToShortId and shortIdToId', () => {
    it('should have bidirectional mapping for all entries', () => {
      const ids = Object.keys(main.idToShortId);
      const shortIds = Object.keys(main.shortIdToId);

      // Every id should map to a shortId and back
      for (const id of ids) {
        const shortId = main.idToShortId[id];
        const backToId = main.shortIdToId[shortId];
        assert.strictEqual(backToId, id, `Mapping broken for ${id} -> ${shortId} -> ${backToId}`);
      }

      // Every shortId should map to an id and back
      for (const shortId of shortIds) {
        const id = main.shortIdToId[shortId];
        const backToShortId = main.idToShortId[id];
        assert.strictEqual(backToShortId, shortId, `Reverse mapping broken for ${shortId} -> ${id} -> ${backToShortId}`);
      }
    });

    it('should have same number of entries in both directions', () => {
      const idCount = Object.keys(main.idToShortId).length;
      const shortIdCount = Object.keys(main.shortIdToId).length;
      assert.strictEqual(idCount, shortIdCount, `Mismatch: ${idCount} ids vs ${shortIdCount} shortIds`);
    });

    it('should have unique shortIds (no collisions)', () => {
      const shortIds = Object.values(main.idToShortId);
      const uniqueShortIds = new Set(shortIds);
      assert.strictEqual(shortIds.length, uniqueShortIds.size, 'Duplicate shortIds found');
    });

    it('should include all settings from SECTIONS', () => {
      const allOptionIds = main.SECTIONS.flatMap(section =>
        section.options.map(opt => opt.id)
      );

      const missingIds = allOptionIds.filter(id => !(id in main.idToShortId));
      assert.strictEqual(missingIds.length, 0, `Missing from idToShortId: ${missingIds.join(', ')}`);
    });
  });

  describe('DEFAULT_SETTINGS', () => {
    it('should include all options from SECTIONS', () => {
      const allOptionIds = main.SECTIONS.flatMap(section =>
        section.options.map(opt => opt.id)
      );

      for (const id of allOptionIds) {
        assert.ok(id in main.DEFAULT_SETTINGS, `Missing default for: ${id}`);
      }
    });

    it('should have correct default values from SECTIONS', () => {
      for (const section of main.SECTIONS) {
        for (const option of section.options) {
          assert.strictEqual(
            main.DEFAULT_SETTINGS[option.id],
            option.defaultValue,
            `Wrong default for ${option.id}: expected ${option.defaultValue}, got ${main.DEFAULT_SETTINGS[option.id]}`
          );
        }
      }
    });

    it('should include OTHER_SETTINGS', () => {
      assert.ok('global_enable' in main.DEFAULT_SETTINGS);
      assert.ok('dark_mode' in main.DEFAULT_SETTINGS);
      assert.ok('schedule' in main.DEFAULT_SETTINGS);
      assert.ok('password' in main.DEFAULT_SETTINGS);
    });
  });

  describe('SECTIONS structure validation', () => {
    it('should have unique option ids across all sections', () => {
      const allIds = main.SECTIONS.flatMap(section =>
        section.options.map(opt => opt.id)
      );
      const uniqueIds = new Set(allIds);

      if (allIds.length !== uniqueIds.size) {
        // Find duplicates
        const seen = new Set();
        const duplicates = [];
        for (const id of allIds) {
          if (seen.has(id)) duplicates.push(id);
          seen.add(id);
        }
        assert.fail(`Duplicate option ids found: ${duplicates.join(', ')}`);
      }
    });

    it('should have valid effect references (effects point to existing options)', () => {
      const allIds = new Set(main.SECTIONS.flatMap(section =>
        section.options.map(opt => opt.id)
      ));

      for (const section of main.SECTIONS) {
        for (const option of section.options) {
          if (option.effects) {
            for (const [triggerValue, effectMap] of Object.entries(option.effects)) {
              for (const targetId of Object.keys(effectMap)) {
                assert.ok(
                  allIds.has(targetId),
                  `Option ${option.id} has effect targeting non-existent option: ${targetId}`
                );
              }
            }
          }
        }
      }
    });

    it('should have boolean defaultValues for all options', () => {
      for (const section of main.SECTIONS) {
        for (const option of section.options) {
          assert.strictEqual(
            typeof option.defaultValue,
            'boolean',
            `Option ${option.id} has non-boolean defaultValue: ${option.defaultValue}`
          );
        }
      }
    });

    it('premium options should be marked consistently', () => {
      for (const section of main.SECTIONS) {
        for (const option of section.options) {
          // premium should be either true or undefined (not false)
          if ('premium' in option) {
            assert.strictEqual(
              option.premium,
              true,
              `Option ${option.id} has premium: ${option.premium} (should be true or omitted)`
            );
          }
        }
      }
    });
  });
});

describe('Grayscale color exceptions', () => {
  const main2 = loadSourceFile('shared/main.js');

  describe('parseGrayscaleExemptChannels', () => {
    it('parses a comma-separated list into normalized handles', () => {
      assertDeepEqual(
        main2.parseGrayscaleExemptChannels('@Veritasium, kurzgesagt ,@3blue1brown'),
        ['@veritasium', '@kurzgesagt', '@3blue1brown']
      );
    });

    it('deduplicates and drops empty tokens', () => {
      assertDeepEqual(
        main2.parseGrayscaleExemptChannels('@a,, @A , a,'),
        ['@a']
      );
    });

    it('returns [] for empty or non-string input', () => {
      assertDeepEqual(main2.parseGrayscaleExemptChannels(''), []);
      assertDeepEqual(main2.parseGrayscaleExemptChannels(null), []);
      assertDeepEqual(main2.parseGrayscaleExemptChannels(undefined), []);
      assertDeepEqual(main2.parseGrayscaleExemptChannels(false), []);
    });
  });

  describe('isGrayscaleExemptPath', () => {
    const handles = ['@veritasium', '@kurzgesagt'];

    it('matches channel root and deeper paths', () => {
      assert.strictEqual(main2.isGrayscaleExemptPath('/@veritasium', handles), true);
      assert.strictEqual(main2.isGrayscaleExemptPath('/@veritasium/videos', handles), true);
      assert.strictEqual(main2.isGrayscaleExemptPath('/@Veritasium', handles), true);
    });

    it('matches encoded and literal non-ASCII handles', () => {
      const unicodeHandles = main2.parseGrayscaleExemptChannels('@日本語, @CAFÉ');
      const pathname = new URL('https://www.youtube.com/@日本語/videos').pathname;
      assert.strictEqual(main2.isGrayscaleExemptPath(pathname, unicodeHandles), true);
      assert.strictEqual(main2.isGrayscaleExemptPath('/@日本語', unicodeHandles), true);
      assert.strictEqual(main2.isGrayscaleExemptPath('/@CAF%C3%89', unicodeHandles), true);
      assert.strictEqual(main2.isGrayscaleExemptPath('/@日本語2', unicodeHandles), false);
    });

    it('rejects malformed percent encoding without throwing', () => {
      assert.strictEqual(main2.isGrayscaleExemptPath('/@bad%', ['@bad%']), false);
      assert.strictEqual(main2.isGrayscaleExemptPath('/@%E6%97', handles), false);
    });

    it('requires an exact handle segment (no prefix matches)', () => {
      assert.strictEqual(main2.isGrayscaleExemptPath('/@veri', handles), false);
      assert.strictEqual(main2.isGrayscaleExemptPath('/@veritasium2', handles), false);
    });

    it('ignores non-channel paths and empty input', () => {
      assert.strictEqual(main2.isGrayscaleExemptPath('/watch?v=abc', handles), false);
      assert.strictEqual(main2.isGrayscaleExemptPath('/', handles), false);
      assert.strictEqual(main2.isGrayscaleExemptPath(null, handles), false);
      assert.strictEqual(main2.isGrayscaleExemptPath('/@veritasium', []), false);
    });
  });
});

describe('Keyword blocking', () => {
  const kw = loadSourceFile('shared/main.js');
  const blocks = (keywords, title) =>
    kw.titleHasBlockedKeyword(title, kw.compileBlockedKeywords(keywords));

  describe('settings', () => {
    it('is a premium setting, off by default, with an empty list', () => {
      const option = kw.SECTIONS.flatMap(s => s.options).find(o => o.id === 'remove_keyword_videos');
      assert.ok(option, 'option missing from SECTIONS');
      assert.strictEqual(option.premium, true);
      assert.strictEqual(kw.DEFAULT_SETTINGS.remove_keyword_videos, false);
      assert.strictEqual(kw.DEFAULT_SETTINGS.blocked_keywords, '');
    });

    it('counts the toggle, not the list, as the premium feature', () => {
      assert.strictEqual(kw.PREMIUM_FEATURE_ID_SET.has('remove_keyword_videos'), true);
      assert.strictEqual(kw.PREMIUM_FEATURE_ID_SET.has('blocked_keywords'), false);
    });

    it('can be exported and imported', () => {
      assert.ok('remove_keyword_videos' in kw.idToShortId);
      assert.ok('blocked_keywords' in kw.idToShortId);
    });
  });

  describe('normalizeKeywordText', () => {
    it('lowercases, strips accents, and collapses whitespace', () => {
      assert.strictEqual(kw.normalizeKeywordText('  ELEIÇÃO   Política\n'), 'eleicao politica');
    });

    it('tolerates non-strings', () => {
      assert.strictEqual(kw.normalizeKeywordText(null), '');
      assert.strictEqual(kw.normalizeKeywordText(undefined), '');
    });
  });

  describe('parseBlockedKeywords', () => {
    it('splits on commas and keeps the user spelling', () => {
      assertDeepEqual(kw.parseBlockedKeywords('Política, Copa do Mundo ,BBB'),
        ['Política', 'Copa do Mundo', 'BBB']);
    });

    it('drops empties and duplicates ignoring case and accents', () => {
      assertDeepEqual(kw.parseBlockedKeywords('política, Politica, ,, POLÍTICA'), ['política']);
    });

    it('drops entries with no letter or digit, which would match every title', () => {
      assertDeepEqual(kw.parseBlockedKeywords('*, **, -, ok'), ['ok']);
    });

    it('returns an empty list for missing or non-string input', () => {
      assertDeepEqual(kw.parseBlockedKeywords(''), []);
      assertDeepEqual(kw.parseBlockedKeywords(null), []);
      assertDeepEqual(kw.parseBlockedKeywords(undefined), []);
      assertDeepEqual(kw.parseBlockedKeywords(false), []);
    });
  });

  describe('titleHasBlockedKeyword', () => {
    it('ignores case and accents in both the keyword and the title', () => {
      assert.strictEqual(blocks('politica', 'ELEIÇÃO e POLÍTICA hoje'), true);
      assert.strictEqual(blocks('POLÍTICA', 'a politica de hoje'), true);
    });

    it('matches whole words only', () => {
      assert.strictEqual(blocks('gol', 'O gol mais bonito'), true);
      assert.strictEqual(blocks('gol', 'Golpe de estado'), false);
      assert.strictEqual(blocks('gol', 'Ontologia'), false);
    });

    it('matches at the start, end, and next to punctuation', () => {
      assert.strictEqual(blocks('bbb', 'BBB 26: tudo sobre'), true);
      assert.strictEqual(blocks('bbb', 'Tudo sobre o BBB'), true);
      assert.strictEqual(blocks('bbb', 'Resumo (BBB), parte 2'), true);
    });

    it('matches multi-word phrases regardless of spacing and case', () => {
      assert.strictEqual(blocks('copa do mundo', 'Copa  do Mundo 2026'), true);
      assert.strictEqual(blocks('copa do mundo', 'Copa e Mundo'), false);
    });

    it('supports * as a wildcard for letters and digits', () => {
      assert.strictEqual(blocks('polit*', 'Os políticos de sempre'), true);
      assert.strictEqual(blocks('polit*', 'Política em 2026'), true);
      assert.strictEqual(blocks('*ismo', 'O capitalismo hoje'), true);
      assert.strictEqual(blocks('polit*', 'Pole position'), false);
    });

    it('treats regex characters in a keyword literally', () => {
      assert.strictEqual(blocks('c++', 'Aprenda C++ agora'), true);
      assert.strictEqual(blocks('c++', 'Aprenda C agora'), false);
      assert.strictEqual(blocks('(x)', 'Resultado (x) final'), true);
      assert.strictEqual(blocks('a.b', 'a-b e axb'), false);
    });

    it('matches when any keyword in the list matches', () => {
      assert.strictEqual(blocks('futebol, política', 'Resumo da política'), true);
      assert.strictEqual(blocks('futebol, política', 'Receita de bolo'), false);
    });

    it('never blocks with an empty list or an empty title', () => {
      assert.strictEqual(blocks('', 'qualquer título'), false);
      assert.strictEqual(blocks('futebol', ''), false);
      assert.strictEqual(blocks('futebol', null), false);
      assert.strictEqual(kw.titleHasBlockedKeyword('x', undefined), false);
    });
  });
});
