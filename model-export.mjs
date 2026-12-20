import { LineBasicMaterial, LineSegments, Mesh } from './vendor/three/three.mjs';
import { GLTFExporter } from './vendor/three/GLTFExporter.mjs';
import { BERKELEY_COUNTRY_CREDIT, BERKELEY_COUNTRY_HREF, BERKELEY_COUNTRY_LICENSE,
    BERKELEY_COUNTRY_SOURCE } from './country-temperature-data.mjs';

function tubeMaterials(geometry, material, capDiffuse) {
    const caps = geometry.getAttribute('capMask');
    if (!caps) return material;

    // glTF uses material groups instead of the viewer's cap shader.
    const indices = geometry.index.array;
    const grouped = new indices.constructor(indices.length);
    let wallEnd = 0, capStart = indices.length;
    for (let i = 0; i < indices.length; i += 3) {
        const cap = caps.getX(indices[i]);
        if (cap) capStart -= 3;
        const start = cap ? capStart : wallEnd;
        grouped[start] = indices[i];
        grouped[start + 1] = indices[i + 1];
        grouped[start + 2] = indices[i + 2];
        if (!cap) wallEnd += 3;
    }
    geometry.index.array = grouped;
    geometry.addGroup(0, wallEnd, 0);
    geometry.addGroup(capStart, indices.length - capStart, 1);
    geometry.deleteAttribute('capMask');
    const matte = material.clone();
    matte.roughness = 1;
    matte.color.multiplyScalar(capDiffuse);
    return [material, matte];
}

export function createExportModel({ mesh, line, capDiffuse, provisionalTip, sourceLabel, localSnapshot }) {
    // The thin line shares the tube's color buffer but exports as a true centerline.
    const geometry = (line ? line.centerGeometry : mesh.geometry).clone();
    geometry.setDrawRange(0, Infinity);
    geometry.attributes.color.array.set(mesh.geometry.userData.originalColorArray);
    // Three.js shares geometry.userData on clone and serializes it on every primitive.
    geometry.userData = {};
    const model = line
        ? new LineSegments(geometry, new LineBasicMaterial({ vertexColors: true }))
        : new Mesh(geometry, tubeMaterials(geometry, mesh.material.clone(), capDiffuse));
    if (provisionalTip) model.userData.provisionalEndpoint = {
        ...provisionalTip, source: sourceLabel, note: 'Mean of available daily anomalies'
    };
    if (localSnapshot?.source === BERKELEY_COUNTRY_SOURCE) model.userData.dataAttribution = {
        source: BERKELEY_COUNTRY_CREDIT, sourceUrl: BERKELEY_COUNTRY_HREF, licenseUrl: BERKELEY_COUNTRY_LICENSE,
        location: localSnapshot.location.name, release: localSnapshot.release, through: localSnapshot.through,
        note: 'Adapted from the monthly country time series.'
    };
    return model;
}

export async function exportModel(options) {
    const model = createExportModel(options);
    try {
        const buffer = await new GLTFExporter().parseAsync(model, { binary: true });
        return new Blob([buffer], { type: 'model/gltf-binary' });
    } finally {
        model.geometry.dispose();
        for (const material of [model.material].flat()) material.dispose();
    }
}
