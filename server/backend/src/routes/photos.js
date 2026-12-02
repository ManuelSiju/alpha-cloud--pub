'use strict';

const express = require('express');
const router = express.Router();
const { tailscaleAuth } = require('../middleware/auth');
const photoController = require('../controllers/photoController');

router.use(tailscaleAuth);

router.get('/people', photoController.listPeople);
router.get('/people/suggestions', photoController.suggestions);
router.get('/people/:personId', photoController.getPerson);
router.patch('/people/:personId', photoController.updatePerson);
router.post('/people/:personId/merge', photoController.mergePeople);
router.delete('/faces/:faceId/person', photoController.removeFace);
router.get('/faces/:faceId/crop', photoController.faceCrop);
router.post('/rescan', photoController.rescan);

module.exports = router;
