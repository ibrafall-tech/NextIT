'use strict';
const { createEquipmentRepository } = require('./equipmentRepository');
const { createMaintenanceRepository } = require('./maintenanceRepository');
const { createPanneRepository } = require('./panneRepository');
const { createListRepository, createSettingsRepository } = require('./referenceRepository');
const { createHistoryRepository, createDecisionRepository, createImportRepository, createSnapshotRepository } = require('./trackingRepository');
const { createFamilyRepository, createTypeConfigRepository, createGroupDecisionRepository } = require('./categoryRepository');
const { createInventoryRepository } = require('./inventaireRepository');

function createRepositories(db) {
  return {
    equipments: createEquipmentRepository(db),
    maintenances: createMaintenanceRepository(db),
    pannes: createPanneRepository(db),
    lists: createListRepository(db),
    settings: createSettingsRepository(db),
    history: createHistoryRepository(db),
    decisions: createDecisionRepository(db),
    imports: createImportRepository(db),
    snapshots: createSnapshotRepository(db),
    familles: createFamilyRepository(db),
    types: createTypeConfigRepository(db),
    groupDecisions: createGroupDecisionRepository(db),
    inventaire: createInventoryRepository(db),
  };
}

module.exports = { createRepositories };
