const debug = require('debug')('branch');
const fs = require('fs');
const path = require('path');
const { matchedData } = require('express-validator');
const db = require('../db/db');
const patch = require('./patch');
const cog = require('../cog_path');
const gdalProcessing = require('../gdal_processing');

const START_INTERSECT_FILENAME = 'result_intersection_';

async function getBranches(req, _res, next) {
  debug('>>GET branches');
  if (req.error) {
    next();
    return;
  }
  const params = matchedData(req);
  const { idCache } = params;
  try {
    const branches = await db.getBranches(req.client, idCache);
    if (this.column) {
      // req.result = { getBranches: branches.map((branch) => branch[this.column]), code: 200 };
      if (!req.result) req.result = {};
      req.result.getBranches = branches.map((branch) => branch[this.column]);
    } else {
      req.result = { json: branches, code: 200 };
    }
  } catch (error) {
    debug(error);
    req.error = error;
  }
  debug('  next>>');
  next();
}

async function postBranch(req, _res, next) {
  debug('>>POST Branch');
  if (req.error) {
    next();
    return;
  }
  const params = matchedData(req);
  const { name, idCache } = params;

  try {
    const idBranch = await db.insertBranch(req.client, name, idCache);
    req.result = { json: { name, id: idBranch }, code: 200 };
  } catch (error) {
    debug(error);
    if (error.constraint === 'branches_name_id_cache_key') {
      req.error = {
        json: {
          msg: 'A branch with this name already exists.',
          function: 'insertBranch',
        },
        code: 406,
      };
    } else {
      req.error = error;
    }
  }
  debug('  next>>');
  next();
}

async function deleteBranch(req, _res, next) {
  debug('>>DELETE branch');
  if (req.error) {
    next();
    return;
  }
  const params = matchedData(req);
  const { idBranch } = params;

  try {
    const branchName = await db.deleteBranch(req.client, idBranch);
    if (branchName === null) {
      req.error = {
        json: {
          msg: `Branch '${idBranch}' can't be deleted.`,
          function: 'deleteBranch',
        },
        code: 406,
      };
    } else {
      req.result = { json: `branche '${branchName}' détruite`, code: 200 };
    }
  } catch (error) {
    debug(error);
    req.error = error;
  }
  debug('  next>>');
  next();
}

async function createMergeBranch(req, res, next) {
  debug('~~~createMergeBranch~~~');
  if (req.error) {
    next();
    return;
  }
  const params = matchedData(req);
  const { idBranch, idBrToMerge: idBranches, nameBranch } = params;
  debug(idBranch, idBranches, nameBranch);
  let idNewBranch;
  // Check that the branches are on the same cache
  const cacheBranches = await db.getBranches(req.client, req.cache_packo.id);
  const cacheBranchIds = cacheBranches.map((branch) => branch.id);
  if (idBranches.find((id) => !cacheBranchIds.includes(id))) {
    req.error = {
      msg: 'Merging is not possible; not all branches are in the same cache.',
      code: 406,
      function: 'merge',
    };
    next();
    return;
  }

  // We start by creating a copy of the branch
  // with the correct name and a new ID
  try {
    // establishment of the new branch
    idNewBranch = await db.insertBranch(req.client, nameBranch, req.cache_packo.id);
    debug('new branch : ', idNewBranch);
    // incorporation of the database corrections into this new branch
    const patches = await db.getActivePatches(req.client, idBranch);
    let selectedSlabs = new Set();
    patches.features.forEach(async (feature) => {
      // the tiles are added to the list of affected tiles
      feature.properties.slabs.forEach((slab) => {
        selectedSlabs.add(JSON.stringify(slab));
      });
    });
    selectedSlabs = Array.from(selectedSlabs).map((slab) => JSON.parse(slab));
    debug('slabs to copy : ', selectedSlabs, idBranch, idNewBranch);
    // We copy the image files to the cache for this new branch
    selectedSlabs.forEach((slab) => {
      const cogPath = cog.getSlabPath(
        slab[0],
        slab[1],
        slab[2],
        req.overviews.pathDepth,
      );
      const graphDir = path.join(req.cache_packo.path, 'graph', cogPath.dirPath);
      const orthoDir = path.join(req.cache_packo.path, 'ortho', cogPath.dirPath);
      const opiDir = path.join(req.cache_packo.path, 'opi', cogPath.dirPath);
      debug(orthoDir);
      const arrayLinkOrtho = fs.readdirSync(orthoDir).filter(
        (filename) => (filename.startsWith(`${idBranch}_${cogPath.filename}`)),
      );
      const regex = new RegExp(`^${idBranch}_`);
      debug(regex);
      arrayLinkOrtho.forEach((file) => {
        const newName = file.replace(regex, `${idNewBranch}_`);
        debug('copy ', file, newName);
        // fs.copyFileSync(path.join(orthoDir, file), path.join(orthoDir, newName));
        const data = fs.readFileSync(path.join(orthoDir, file));
        fs.writeFileSync(path.join(orthoDir, newName), data);
      });
      debug(graphDir);
      const arrayLinkGraph = fs.readdirSync(graphDir).filter(
        (filename) => (filename.startsWith(`${idBranch}_${cogPath.filename}`)),
      );
      arrayLinkGraph.forEach((file) => {
        const newName = file.replace(regex, `${idNewBranch}_`);
        debug('copy ', file, newName);
        // fs.copyFileSync(path.join(graphDir, file), path.join(graphDir, newName));
        const data = fs.readFileSync(path.join(graphDir, file));
        fs.writeFileSync(path.join(graphDir, newName), data);
      });
      debug(opiDir);
      const arrayLinkOpi = fs.readdirSync(opiDir).filter(
        (filename) => (filename.startsWith(`${idBranch}_${cogPath.filename}`)),
      );
      arrayLinkOpi.forEach((file) => {
        const newName = file.replace(regex, `${idNewBranch}_`);
        debug('copy ', file, newName);
        // fs.copyFileSync(path.join(opiDir, file), path.join(opiDir, newName));
        const data = fs.readFileSync(path.join(opiDir, file));
        fs.writeFileSync(path.join(opiDir, newName), data);
      });
    });
    // We add the patches to the database on this new branch
    for (const feature of patches.features) {
      debug(feature.properties);
      const patchInserted = await db.insertPatch(req.client,
        idNewBranch,
        feature.geometry,
        {
          ref: feature.properties.id_opi,
          sec: feature.properties.id_opisec,
        },
        feature.properties.is_auto);
      const idNewPatch = patchInserted.id_patch;

      const slabs = feature.properties.slabs.map((s) => ({ x: s[0], y: s[1], z: s[2] }));

      // Add the slabs corresponding to the patch to the relevant table
      await db.insertSlabs(req.client, idNewPatch, slabs);
    }
    req.mergedPatches = patches;
  } catch (error) {
    debug(error);
    req.error = {
      msg: `Branch '${idBranch}' merge failed with error: ${error.message}`,
      code: 406,
      function: 'merge',
    };
    next();
    return;
  }

  // As this may take a long time, we need to set up a process
  const idProcess = await db.createProcess(req.client, `0/${idBranches.length} branch merged`,
    `base: ${idBranch} + branch: ${idBranches} -> ${idNewBranch} (${nameBranch})`);
  // It returns name, id branch and id of long-term process
  req.result = { json: { nameBranch, idNewBranch, idProcess }, code: 200 };
  // Will terminates the current process but does not close the pgClient
  next();
}

async function mergeBranches(req, res, next) {
  debug('~~~mergeBranches~~~');
  if (req.error) {
    next();
    return;
  }
  const params = matchedData(req);
  const { idBrToMerge: idBranches, nameBranch } = params;

  //  We apply the patches from the other branches to this new branch
  debug(`Loop on ids Branches ${idBranches}`);
  const intersectGeoJson = {
    type: 'FeatureCollection',
    crs: {
      type: 'name',
      properties: {
        name: `urn:ogc:def:crs:${req.cache_packo.crs.replace(':', '::')}`,
      },
    },
    features: [],
  };

  let status = 'succeed';
  try {
    for (const [i, idBrProcessed] of idBranches.entries()) {
      // Processing a branch
      const patches = await db.getActivePatches(req.client, idBrProcessed);
      debug('>>applyPatches', patches.features);
      // Cloning patches to modify one of them
      const patchToApply = {
        type: patches.type,
        crs: patches.crs,
      };
      for (const feature of patches.features) {
        // Check whether the entry intersects with another entry in the merge branch
        for (const featureMerged of req.mergedPatches.features) {
          const intersection = gdalProcessing.geometriesIntersection(
            feature.geometry,
            feature.properties.is_auto,
            featureMerged.geometry,
            featureMerged.properties.is_auto,
            req.overviews.crs.code,
            req.overviews.resolution,
          );
          if (intersection && !intersection.isEmpty()) {
            const centroid = intersection.centroid();
            debug(`Ids Patch intersect: ${feature.properties.id}, `
              + `${featureMerged.properties.id}.\n`
              + `Centroid of intersection: ${centroid.x}, ${centroid.y}.`);
            intersectGeoJson.features.push({
              type: 'Feature',
              geometry: centroid.toObject(),
              properties: {
                idPatch: feature.properties.id,
                idBranch: feature.properties.id_branch,
                idPatchBase: featureMerged.properties.id,
                idBranchBase: featureMerged.properties.id_branch,
              },
            });
          }
        }
        // Applying the patch
        patchToApply.features = [feature];
        await patch.applyPatch(
          req.client,
          req.overviews,
          req.cache_packo.path,
          req.result.json.idNewBranch,
          patchToApply,
        );
      }
      debug('end to applyPatches');
      // Add patches applied to the patches in the branch
      req.mergedPatches.features = req.mergedPatches.features.concat(patches.features);
      await db.updateProgress(req.client, req.result.json.idProcess,
        `${(i + 1)}/${idBranches.length} branch merged`);

      // Open a transaction for each branch operation
      // middleware pgClient.open, begin the transaction before this middleware
      // middleware pgClient.close, end the transaction after this middleware
      await db.endTransaction(req.client, !(req.error));
      await db.beginTransaction(req.client);
    }
  } catch (error) {
    debug(error);
    status = 'failed';
  }
  // final step to update the process
  await db.finishProcess(req.client, status, req.result.json.idProcess, 'done');

  const dir = `${req.cache_packo.path}/alertes_merge`;
  try {
    fs.mkdirSync(dir);
  } catch (error) {
    if (error.code !== 'EEXIST') debug(error);
  }
  fs.writeFileSync(`${dir}/${START_INTERSECT_FILENAME}${nameBranch}.geojson`,
    JSON.stringify(intersectGeoJson));
  next();
}

async function getCachePath(req, _res, next) {
  debug('>>GET CachePath');
  if (req.error) {
    next();
    return;
  }
  const params = matchedData(req);
  const { idBranch } = params;
  try {
    const cache = await db.getCache(req.client, idBranch);
    req.dir_cache = cache.path;
    req.cache_packo = cache;
  } catch (error) {
    debug(error);
    req.error = error;
  }
  debug('  next>>');
  next();
}

module.exports = {
  getBranches,
  postBranch,
  deleteBranch,
  createMergeBranch,
  mergeBranches,
  getCachePath,
};
