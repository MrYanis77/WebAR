-- Audit technique du 01/12 : un partenaire peut, lui aussi, proposer un emplacement d'affichage pour ses
-- affiches. L'emplacement proposé reste fermé (active = FALSE) jusqu'à sa validation par un agent ; la
-- colonne garde le partenaire qui l'a proposé (elle est vidée à la validation).
-- mysql -u root webar < database/migrations/2026-12-02_emplacements_proposes.sql
ALTER TABLE zone_affichage
  ADD COLUMN propose_par_id INT UNSIGNED NULL DEFAULT NULL COMMENT 'Partenaire qui a proposé cet emplacement (vide : créé ou validé par la mairie)' AFTER active,
  ADD KEY fk_zone_propose_par (propose_par_id),
  ADD CONSTRAINT fk_zone_propose_par FOREIGN KEY (propose_par_id) REFERENCES compte (id) ON DELETE SET NULL;
