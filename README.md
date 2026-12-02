# CustomGoogleFormsDisplay

Lit l'export CSV des réponses d'un Google Forms et les affiche comme dans Forms, avec les réponses mélangées question par question pour rester anonyme. Pas de serveur, pas de JSON à préparer : le CSV suffit.

![Résumé des réponses](screenshots/01-resume.jpg)

## Lancer

```sh
npm start
```

Puis ouvrir http://localhost:5173 (ouvrir `index.html` directement fonctionne aussi). Les tests se lancent avec `npm test`.

## Comment ça marche

Le type de chaque question est deviné à partir des réponses : choix unique (camembert), cases à cocher (barres), échelle, date, heure, nombre, texte court ou long, grille. Si c'est faux, on le change avec le menu en haut à droite de la question.

![Échelle](screenshots/02-echelle.jpg)

Le CSV ne contient pas les options qui n'ont reçu aucune réponse. Elles sont reprises d'autres questions qui partagent la même liste (par exemple les membres), ou ajoutées à la main avec le crayon.

![Légende sur plusieurs colonnes](screenshots/03-legende.jpg)

Dans l'onglet Question, le mode dévoilement masque tout et affiche les éléments un par un (touche Espace), au hasard, les premiers ou les derniers parmi les masqués.

![Mode dévoilement](screenshots/04-devoilement.jpg)

## Anonymat

Les réponses texte sont mélangées avec une graine aléatoire, différente à chaque chargement. L'ordre des lignes du CSV n'est jamais affiché.

## Données

Les projets (CSV et réglages) sont enregistrés dans le navigateur, sans chiffrement et sans rien envoyer ailleurs. On les supprime depuis l'accueil.

## Fichiers

- `core.js` : logique (CSV, détection des types, options, mélange, dévoilement)
- `app.js` : interface et enregistrement des projets
- `tests/` : tests de `core.js`
- `sample/` : CSV d'exemple
