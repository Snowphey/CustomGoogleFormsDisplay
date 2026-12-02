'use strict';
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../core.js');

const NAMES = ['Alice', 'Bruno', 'Camille', 'Dylan', 'Eva', 'Félix', 'Gaëlle', 'Hugo'];
const build = (header, rows) => C.buildQuestions(header, rows);
const col = (title, values) => ({ title, values });
/* fabrique un CSV (tableau de lignes) à partir de colonnes {title, values} */
const table = cols => {
  const n = Math.max(...cols.map(c => c.values.length));
  return { header: cols.map(c => c.title), rows: Array.from({ length: n }, (_, i) => cols.map(c => c.values[i] ?? '')) };
};
const typeOf = (values) => C.detect(values);

describe('parseCSV', () => {
  test('lignes simples et BOM', () => {
    assert.deepEqual(C.parseCSV('﻿a,b\n1,2\n'), [['a', 'b'], ['1', '2']]);
  });
  test('guillemets, virgules et guillemets échappés', () => {
    assert.deepEqual(C.parseCSV('"a,b","c ""d"""\nx,y'), [['a,b', 'c "d"'], ['x', 'y']]);
  });
  test('retours à la ligne dans une cellule entre guillemets', () => {
    const r = C.parseCSV('q,r\n"l1\nl2\nl3",ok\n');
    assert.equal(r.length, 2);
    assert.equal(r[1][0], 'l1\nl2\nl3');
    assert.equal(r[1][1], 'ok');
  });
  test('CRLF', () => {
    assert.deepEqual(C.parseCSV('a,b\r\n1,2\r\n'), [['a', 'b'], ['1', '2']]);
  });
  test('séparateur ; détecté (export Excel FR)', () => {
    assert.deepEqual(C.parseCSV('a;b\n1;2'), [['a', 'b'], ['1', '2']]);
  });
  test('des ; entre guillemets ne changent pas le séparateur', () => {
    assert.deepEqual(C.parseCSV('"A;B;C",x\n"1;2",y'), [['A;B;C', 'x'], ['1;2', 'y']]);
  });
  test('lignes vides ignorées', () => {
    assert.equal(C.parseCSV('a,b\n\n1,2\n\n').length, 2);
  });
});

describe('detect : types simples', () => {
  test('dates ISO et JJ/MM/AAAA', () => {
    assert.equal(typeOf(['2026-12-12', '2027-01-09']), 'date');
    assert.equal(typeOf(['12/12/2026', '9/1/2027']), 'date');
  });
  test('heures', () => assert.equal(typeOf(['18:30:00', '19:00']), 'time'));
  test('échelle : petits entiers', () => assert.equal(typeOf(['1', '5', '3', '4', '4']), 'scale'));
  test('nombre : grandes valeurs ou décimaux', () => {
    assert.equal(typeOf(['12', '250', '37']), 'number');
    assert.equal(typeOf(['1,5', '2,5']), 'number');
  });
  test('paragraphe : texte long ou multiligne', () => {
    assert.equal(typeOf(['a'.repeat(120) + ' x', 'b'.repeat(90) + ' y', 'c'.repeat(100) + ' z']), 'paragraph');
    assert.equal(typeOf(['une\nligne', 'deux\nlignes', 'trois', 'quatre']), 'paragraph');
  });
  test('texte court : valeurs toutes différentes', () => {
    assert.equal(typeOf(['Cosmonaute', 'Luthier', 'Psychiatre', 'Streamer', 'Photographe', 'Chef', 'Prof', 'Dev', 'Astronome', 'Pilote', 'Poète', 'Mime']), 'short');
  });
});

describe('detect : choix unique / multiple', () => {
  test('choix unique : peu d\'options qui reviennent', () => {
    const v = ['Café', 'Thé', 'Café', 'Eau', 'Café', 'Thé', 'Eau', 'Café', 'Thé', 'Café'];
    assert.equal(typeOf(v), 'single');
  });
  test('Oui/Non sur peu de réponses', () => {
    assert.equal(typeOf(['Oui', 'Non', 'Oui', 'Oui', 'Non', 'Oui']), 'single');
  });
  test('cases à cocher avec ";"', () => {
    const v = ['Alice;Bob;Chloé', 'Alice;Chloé', 'David', 'Bob;David', 'Alice;David;Chloé', 'Chloé'];
    assert.equal(typeOf(v), 'multiple');
  });
  test('cases à cocher avec ", " (export Google Forms standard)', () => {
    const v = ['Bowling, Karaoké', 'Escape game', 'Bowling, Escape game, Laser game', 'Karaoké, Laser game', 'Bowling', 'Karaoké, Escape game', 'Laser game, Bowling'];
    assert.equal(typeOf(v), 'multiple');
  });
  test('régression : "Oui, une seule fois" n\'est PAS des cases à cocher', () => {
    const v = ['Oui, une seule fois', 'Oui, deux fois', 'Oui, plus de 2 fois', 'Non jamais', 'Oui, plus de 2 fois', 'Oui, une seule fois', 'Oui, plus de 2 fois', 'Oui, deux fois', 'Non jamais', 'Oui, une seule fois'];
    assert.equal(typeOf(v), 'single');
  });
  test('multiInfo renvoie le bon séparateur', () => {
    assert.equal(C.multiInfo(['a;b', 'b;c', 'a;c', 'a']), 'semi');
    assert.equal(C.multiInfo(['pas de séparateur', 'rien', 'ici']), null);
  });
});

describe('tally / orderItems', () => {
  test('insensible à la casse et aux accents', () => {
    const t = C.tally(['Félix', 'felix', 'FÉLIX', 'Eva']);
    assert.equal(t.length, 2);
    assert.equal(t.find(i => C.norm(i.label) === 'felix').count, 3);
  });
  test('couleur extraite du libellé "Lilas (#BF84DC)"', () => {
    const [t] = C.tally(['Lilas (#BF84DC)', 'Lilas (#BF84DC)']);
    assert.equal(t.label, 'Lilas'); assert.equal(t.color, '#BF84DC'); assert.equal(t.count, 2);
  });
  test('échelle connue remise dans l\'ordre', () => {
    const items = C.tally(['Excellent', 'Décevant', 'Bien', 'Moyen']);
    assert.deepEqual(C.orderItems(items).map(i => i.label), ['Décevant', 'Moyen', 'Bien', 'Excellent']);
  });
  test('Oui avant Non', () => {
    assert.deepEqual(C.orderItems(C.tally(['Non', 'Oui', 'Non'])).map(i => i.label), ['Oui', 'Non']);
  });
  test('numérique trié', () => {
    assert.deepEqual(C.orderItems(C.tally(['10', '2', '1', '2'])).map(i => i.label), ['1', '2', '10']);
  });
  test('sinon par nombre de votes décroissant', () => {
    assert.deepEqual(C.orderItems(C.tally(['b', 'a', 'a', 'a', 'b', 'c'])).map(i => i.label), ['a', 'b', 'c']);
  });
});

describe('buildQuestions', () => {
  test('colonnes méta repérées', () => {
    const { header, rows } = table([col('Horodateur', ['2026/01/01 1:00:00 PM UTC+1']), col('Adresse e-mail', ['a@b.c']), col('Q ?', ['x'])]);
    const qs = build(header, rows);
    assert.deepEqual(qs.map(q => q.meta), [true, true, false]);
  });
  test('grille : colonnes "Question [Ligne]" regroupées', () => {
    const { header, rows } = table([col('Note [Ambiance]', ['Bien', 'Moyen']), col('Note [Lieu]', ['Bien', 'Bien']), col('Autre', ['x', 'y'])]);
    const qs = build(header, rows);
    assert.equal(qs.length, 2);
    assert.equal(qs[0].kind, 'grid');
    assert.deepEqual(qs[0].cols.map(c => c.label), ['Ambiance', 'Lieu']);
  });
  test('une seule colonne [..] n\'est pas une grille', () => {
    const { header, rows } = table([col('Question [seule]', ['a', 'b'])]);
    assert.equal(build(header, rows)[0].kind, 'col');
  });
  test('cellules vides ignorées', () => {
    const { header, rows } = table([col('Q', ['a', '', 'b', ' '])]);
    assert.equal(build(header, rows)[0].n, 2);
  });
  test('graines différentes par question', () => {
    const { header, rows } = table([col('A', ['x', 'y']), col('B', ['x', 'y']), col('C', ['x', 'y'])]);
    const seeds = build(header, rows).map(q => q.seed);
    assert.equal(new Set(seeds).size, 3);
  });
});

describe('vocabulaire global (noms partagés entre questions)', () => {
  const multi = (k) => Array.from({ length: 12 }, (_, i) => [0, 1, 2].map(j => NAMES[(i * k + j * 3) % NAMES.length]).filter((v, x, a) => a.indexOf(v) === x).join(';'));
  const single = Array.from({ length: 10 }, (_, i) => NAMES[i % 5]);   // 5 noms différents sur 10 réponses
  const { header, rows } = table([col('Qui A ? (3 maxi)', multi(1)), col('Qui B ? (3 maxi)', multi(5)), col('Qui est le plus riche ?', single)]);
  const qs = build(header, rows);
  test('multiples détectés', () => { assert.equal(qs[0].type, 'multiple'); assert.equal(qs[1].type, 'multiple'); });
  test('"Qui est le plus riche ?" reconnu comme choix unique grâce au vocabulaire', () => {
    assert.equal(qs[2].type, 'single');
    assert.equal(qs[2].fromVocab, true);
  });
  test('options à 0 vote déduites des autres questions', () => {
    C.computeInference(qs);
    const items = C.buildItems(qs[2]);
    assert.ok(items.length > new Set(single).size);
    assert.ok(items.some(i => i.count === 0));
    assert.deepEqual(items.map(i => i.label), [...items.map(i => i.label)].sort((a, b) => a.localeCompare(b, 'fr')));
  });
  test('une option propre à une seule question n\'est pas importée', () => {
    const a = multi(1).map((v, i) => i === 0 ? v + ';Personne (égoïste)' : v);
    const t = table([col('A', a), col('B', multi(5)), col('C', single)]);
    const q = build(t.header, t.rows); C.computeInference(q);
    const labels = C.buildItems(q[2]).map(i => i.label);
    assert.ok(!labels.includes('Personne (égoïste)'));
  });
});

describe('buildItems', () => {
  const q = type => ({ type, values: ['Oui', 'Oui', 'Oui'], kind: 'col' });
  test('Oui/Non incomplet : complète avec l\'option manquante à 0', () => {
    const items = C.buildItems(q('single'));
    assert.deepEqual(items.map(i => [i.label, i.count]), [['Oui', 3], ['Non', 0]]);
  });
  test('options manuelles : ordre imposé, réponses non déclarées ajoutées à la fin', () => {
    const qq = { type: 'single', kind: 'col', values: ['b', 'b', 'a', 'z'], options: ['c', 'b', 'a'] };
    assert.deepEqual(C.buildItems(qq).map(i => [i.label, i.count]), [['c', 0], ['b', 2], ['a', 1], ['z', 1]]);
  });
  test('cases à cocher : une personne peut cocher plusieurs options', () => {
    const qq = { type: 'multiple', kind: 'col', sep: 'semi', values: ['a;b', 'a', 'b;c'] };
    const m = Object.fromEntries(C.buildItems(qq).map(i => [i.label, i.count]));
    assert.deepEqual(m, { a: 2, b: 2, c: 1 });
  });
});

describe('données des graphiques', () => {
  test('scaleData : plage 1..5 complétée, moyenne et médiane', () => {
    const d = C.scaleData(['1', '1', '2', '4']);
    assert.deepEqual(d.range, [1, 2, 3, 4, 5]);
    assert.equal(d.counts[1], 2);
    assert.equal(d.mean, 2);
    assert.equal(d.median, 2);
  });
  test('scaleData : échelle 0-10 gardée', () => {
    assert.equal(C.scaleData(['0', '10']).range.length, 11);
  });
  test('dateGroups : regroupement par mois, tri chronologique, compteur de jours', () => {
    const g = C.dateGroups({ values: ['2027-01-09', '2026-12-19', '2026-12-12', '2026-12-19'] });
    assert.equal(g.length, 2);
    assert.deepEqual(g[0].days.map(d => [d.key, d.count]), [['2026-12-12', 1], ['2026-12-19', 2]]);
    assert.equal(g[1].days[0].key, '2027-01-09');
  });
  test('timeItems : normalise 9:00 / 09:00:00 et trie', () => {
    assert.deepEqual(C.timeItems(['19:00:00', '9:00', '09:00:00']), [{ label: '09:00', count: 2 }, { label: '19:00', count: 1 }]);
  });
  test('gridData : lignes × colonnes ordonnées', () => {
    const q = { cols: [{ label: 'Ambiance', values: ['Excellent', 'Bien'] }, { label: 'Lieu', values: ['Moyen', 'Bien'] }] };
    const g = C.gridData(q);
    assert.deepEqual(g.labels.map(l => l.label), ['Moyen', 'Bien', 'Excellent']);
    assert.deepEqual(g.rows[0].cnt, [0, 1, 1]);
    assert.equal(g.rows[1].tot, 2);
  });
});

describe('mélange (anonymisation)', () => {
  const vals = Array.from({ length: 30 }, (_, i) => 'r' + i);
  test('c\'est une permutation (rien perdu, rien dupliqué)', () => {
    assert.deepEqual([...C.shuffled(vals, 123)].sort(), [...vals].sort());
  });
  test('ne modifie pas le tableau d\'origine', () => {
    const copy = [...vals]; C.shuffled(vals, 5); assert.deepEqual(vals, copy);
  });
  test('stable pour une graine donnée, différent pour une autre', () => {
    assert.deepEqual(C.shuffled(vals, 7), C.shuffled(vals, 7));
    assert.notDeepEqual(C.shuffled(vals, 7), C.shuffled(vals, 8));
  });
  test('l\'ordre mélangé diffère de l\'ordre du fichier', () => {
    assert.notDeepEqual(C.shuffled(vals, 42), vals);
  });
  test('les graines initiales sont aléatoires d\'un chargement à l\'autre', () => {
    const t = table([col('A', ['x', 'y']), col('B', ['x', 'y'])]);
    const s1 = build(t.header, t.rows).map(q => q.seed), s2 = build(t.header, t.rows).map(q => q.seed);
    assert.notDeepEqual(s1, s2);
  });
  test('deux questions de même contenu sont mélangées indépendamment', () => {
    const t = table([col('A', vals), col('B', vals)]);
    const [a, b] = build(t.header, t.rows);
    assert.notDeepEqual(C.textList(a, true), C.textList(b, true));
  });
  test('textList sans mélange garde l\'ordre du fichier', () => {
    assert.deepEqual(C.textList({ values: vals, seed: 1 }, false), vals);
  });
});

describe('mode dévoilement', () => {
  const keys = ['a', 'b', 'c', 'd', 'e'];
  test('premiers : le premier masqué', () => {
    assert.equal(C.pickReveal(keys, new Set(['a']), 'first'), 'b');
  });
  test('derniers : le dernier masqué', () => {
    assert.equal(C.pickReveal(keys, new Set(['e']), 'last'), 'd');
  });
  test('hasard : toujours parmi les masqués, couvre tout à la longue', () => {
    const seen = new Set(), rev = new Set(['b', 'd']);
    for (let i = 0; i < 200; i++) { const k = C.pickReveal(keys, rev, 'random'); assert.ok(!rev.has(k)); seen.add(k); }
    assert.deepEqual([...seen].sort(), ['a', 'c', 'e']);
  });
  test('hasard avec rnd=0.999… ne dépasse pas', () => {
    assert.equal(C.pickReveal(keys, new Set(), 'random', () => 0.9999999), 'e');
  });
  test('rien à dévoiler => null', () => {
    assert.equal(C.pickReveal(keys, new Set(keys), 'first'), null);
  });
  test('dévoiler tout un par un vide la liste', () => {
    const rev = new Set(); let k;
    while ((k = C.pickReveal(keys, rev, 'random'))) rev.add(k);
    assert.equal(rev.size, keys.length);
  });
  test('revealUnits : une clé par option / valeur / réponse', () => {
    const single = { type: 'single', kind: 'col', values: ['a', 'a', 'b'] };
    assert.equal(C.revealUnits(single, true).length, 2);
    assert.deepEqual(C.revealUnits({ type: 'scale', values: ['1', '2'] }, true), ['1', '2', '3', '4', '5']);
    assert.equal(C.revealUnits({ type: 'paragraph', values: ['x', 'y', 'z'], seed: 1 }, true).length, 3);
    assert.deepEqual(C.revealUnits({ type: 'grid', cols: [{ label: 'A' }, { label: 'B' }] }, true), ['A', 'B']);
    assert.deepEqual(C.revealUnits({ type: 'date', values: ['2026-12-12', '2026-12-12', '2026-12-19'] }, true), ['2026-12-12', '2026-12-19']);
  });
});

describe('projets locaux', () => {
  test('projectId : stable pour un même CSV, différent sinon', () => {
    assert.equal(C.projectId('a,b\n1,2'), C.projectId('a,b\n1,2'));
    assert.notEqual(C.projectId('a,b\n1,2'), C.projectId('a,b\n1,3'));
  });
  test('collectSettings / applySettings : aller-retour', () => {
    const t = table([col('Q1', ['a', 'b', 'a']), col('Q2', ['x', 'y', 'z'])]);
    const qs = build(t.header, t.rows);
    qs[1].type = 'single'; qs[0].options = ['a', 'b', 'c'];
    const s = JSON.parse(JSON.stringify(C.collectSettings(qs)));      // comme après IndexedDB
    const fresh = build(t.header, t.rows);
    C.applySettings(fresh, s);
    assert.equal(fresh[1].type, 'single');
    assert.deepEqual(fresh[0].options, ['a', 'b', 'c']);
  });
  test('un type inchangé n\'est pas enregistré', () => {
    const t = table([col('Q1', ['a', 'b', 'c'])]);
    assert.deepEqual(C.collectSettings(build(t.header, t.rows)).types, {});
  });
  test('applySettings ignore les types invalides et les paramètres absents', () => {
    const t = table([col('Q1', ['a', 'b', 'c'])]);
    const qs = build(t.header, t.rows); const before = qs[0].type;
    C.applySettings(qs, { types: { 'col:Q1': 'n-importe-quoi' } });
    C.applySettings(qs, undefined);
    assert.equal(qs[0].type, before);
  });
});

describe('jeu d\'exemple (sample/reponses-exemple.csv)', () => {
  const csv = fs.readFileSync(path.join(__dirname, '..', 'sample', 'reponses-exemple.csv'), 'utf8');
  const rows = C.parseCSV(csv);
  const qs = C.buildQuestions(rows[0], rows.slice(1));
  const byTitle = t => qs.find(q => q.title.startsWith(t));
  test('42 réponses', () => assert.equal(rows.length - 1, 42));
  const expected = {
    'Quelle est ta boisson': 'single', 'Quelles activités': 'multiple', 'Sur une échelle': 'scale',
    'Quelle date': 'date', 'À quelle heure': 'time', 'Quelle est ta couleur': 'single',
    'Dans quelle ville': 'single', 'Note la dernière soirée': 'grid', 'Un souvenir': 'paragraph',
    'Une idée de nom': 'short', 'Des remarques': 'paragraph', 'Qui est le plus drôle': 'multiple',
    'Qui a le meilleur': 'multiple', 'Tu serais partant': 'single'
  };
  for (const [title, type] of Object.entries(expected)) test(`${title} → ${type}`, () => assert.equal(byTitle(title).type, type));
  test('horodateur et e-mail masqués comme méta', () => {
    assert.ok(byTitle('Horodateur').meta); assert.ok(byTitle('Adresse e-mail').meta);
  });
  test('les couleurs "(#hex)" sont reconnues', () => {
    const items = C.buildItems(byTitle('Quelle est ta couleur'));
    assert.ok(items.every(i => /^#[0-9A-F]{6}$/i.test(i.color)));
  });
  test('la grille est ordonnée Décevant → Excellent', () => {
    assert.deepEqual(C.gridData(byTitle('Note la dernière')).labels.map(l => l.label), ['Décevant', 'Moyen', 'Bien', 'Excellent']);
  });
});
