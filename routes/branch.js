const router = require('express').Router();
const { query, param } = require('express-validator');

const validateParams = require('../paramValidation/validateParams');
const createErrMsg = require('../paramValidation/createErrMsg');

const cache = require('../middlewares/cache');
const branch = require('../middlewares/branch');
const pgClient = require('../middlewares/pgClient');
const { returnMsg, returnMsgAndNext } = require('../middlewares/returnMsg');

router.get('/branches',
  pgClient.open,
  cache.getCaches.bind({ column: 'id' }),
  [
    query('idCache')
      .if(query('idCache').exists())
      .custom((value, { req }) => req.result.json.includes(Number(value)))
      .withMessage(createErrMsg.invalidParameter('idCache')),
  ],
  validateParams,
  branch.getBranches,
  pgClient.close,
  returnMsg);

router.post('/branch',
  pgClient.open,
  cache.getCaches.bind({ column: 'id' }),
  [
    query('name')
      .exists().withMessage(createErrMsg.missingParameter('name')),
    query('idCache')
      .exists().withMessage(createErrMsg.missingParameter('idCache'))
      .custom((value, { req }) => req.result.json.includes(Number(value)))
      .withMessage(createErrMsg.invalidParameter('idCache')),
  ],
  validateParams,
  branch.postBranch,
  pgClient.close,
  returnMsg);

router.delete('/branch',
  pgClient.open,
  branch.getBranches.bind({ column: 'id' }),
  [
    query('idBranch')
      .exists().withMessage(createErrMsg.missingParameter('idBranch'))
      .custom((value, { req }) => req.result.getBranches.includes(Number(value)))
      .withMessage(createErrMsg.invalidParameter('idBranch')),
  ],
  validateParams,
  branch.deleteBranch,
  pgClient.close,
  returnMsg);

router.post('/:idBranch/merge',
  pgClient.open,
  branch.getBranches.bind({ column: 'id' }),
  [
    param('idBranch')
      .exists().withMessage(createErrMsg.missingParameter('idBranch'))
      .bail()
      .toInt()
      .withMessage(createErrMsg.InvalidEntity('idBranch', 'integer'))
      .bail()
      .custom((value, { req }) => req.result.getBranches.includes(value))
      .withMessage(createErrMsg.invalidParameter('idBranch'))
      .bail(),
    query('nameBranch')
      .exists().withMessage(createErrMsg.missingParameter('nameBranch'))
      .bail(),
    query('idBrToMerge')
      .exists().withMessage(createErrMsg.missingParameter('idBrToMerge'))
      .bail()
      .customSanitizer((value) => (Array.isArray(value) ? value : [value]).map(Number))
      .custom((BranchIds) => BranchIds.every((id) => Number.isInteger(id)))
      .withMessage(createErrMsg.InvalidEntity('idBrToMerge', 'integer'))
      .bail()
      .custom((BranchIds) => new Set(BranchIds).size === BranchIds.length)
      .withMessage(createErrMsg.invalidParameter('idBrToMerge (doublons)'))
      .bail()
      .custom((BranchIds, { req }) => BranchIds.every((id) => id !== req.params.idBranch))
      .withMessage('idBrToMerge ne doit pas contenir idBranch.')
      .bail()
      .custom((BranchIds, { req }) => BranchIds.every(
        (id) => req.result.getBranches.includes(id),
      ))
      .withMessage(createErrMsg.invalidParameter('idBrToMerge'))
      .bail(),
  ],
  validateParams,
  branch.getCachePath,
  cache.getOverviews,
  branch.createMergeBranch,
  pgClient.close,
  returnMsgAndNext,
  /*
  Continuation of the branch merge process, carried out asynchronously.
  The process can be tracked using the process ID 'idProcess'.
  */
  pgClient.open,
  branch.mergeBranches,
  pgClient.close,
  () => {
    // Final middleware to complete the process.
    // To ensure that the `next` call in `pgClient.close` correctly finds a middleware.
  });

module.exports = router;
