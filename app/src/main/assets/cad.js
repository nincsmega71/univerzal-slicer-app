importScripts("occt-import-js.js");
self.onmessage = async ({ data: { ext, buffer, quality } }) => {
  try {
    const kernel = await occtimportjs({ locateFile: (p) => new URL(p, self.location.href).href });
    const read = /^st/.test(ext) ? "ReadStepFile" : ext === "brep" ? "ReadBrepFile" : "ReadIgesFile";
    const result = kernel[read](new Uint8Array(buffer), { linearUnit: "millimeter", linearDeflectionType: quality ? "absolute_value" : "bounding_box_ratio", linearDeflection: quality ? quality[0] : 4e-4, angularDeflection: quality ? quality[1] * Math.PI / 180 : 0.24 });
    if (!result.success || !result.meshes || !result.meshes.length) throw Error();
    if ((ext === "igs" || ext === "iges") && result.meshes.length > 1 && result.meshes.every((m) => m.index.array.length === 3 && !m.color)) {
      const count = result.meshes.length;
      if (count > 18e5) throw Error("A CAD-f\xE1jl t\xFAl sok h\xE1romsz\xF6gb\u0151l \xE1ll.");
      let p = new Float32Array(9 * count), idx = new Uint32Array(3 * count);
      result.meshes.forEach((m, i) => {
        const v = m.attributes.position.array;
        m.index.array.forEach((j, k) => {
          idx[3 * i + k] = 3 * i + k;
          for (let a = 0; a < 3; a++) p[9 * i + 3 * k + a] = v[3 * j + a];
        });
      });
      postMessage({ meshes: [{ name: "IGES", p, idx }] }, [p.buffer, idx.buffer]);
      return;
    }
    let arrays = [], n = 0;
    let meshes = result.meshes.map((m) => {
      n += m.index.array.length;
      if (n > 54e5) throw Error("A CAD-f\xE1jl t\xFAl sok h\xE1romsz\xF6gb\u0151l \xE1ll. V\xE1lassz durv\xE1bb h\xE1l\xF3t.");
      let p = new Float32Array(m.attributes.position.array), idx = new Uint32Array(m.index.array);
      let normals = m.attributes.normal ? new Float32Array(m.attributes.normal.array) : null;
      arrays.push(p.buffer, idx.buffer);
      if (normals) arrays.push(normals.buffer);
      return { name: m.name, color: m.color, p, idx, normals };
    });
    postMessage({ meshes }, arrays);
  } catch (e) {
    postMessage({ error: (e.message || "").startsWith("A CAD") ? e.message : "A CAD-f\xE1jl nem tartalmaz beolvashat\xF3 testet." });
  }
};
