-- Les droits de l'utilisateur de la base de test (plan PR-04, § 3.1) : les seules bases
-- `reco_test_…`, que chaque fichier de test crée et supprime. L'image le crée sans droits
-- (aucune MARIADB_DATABASE) ; ce fichier tourne une fois, à la création du conteneur.
GRANT ALL PRIVILEGES ON `reco\_test\_%`.* TO 'reco_test'@'%';
FLUSH PRIVILEGES;
