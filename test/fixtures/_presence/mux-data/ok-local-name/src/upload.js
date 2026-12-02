export async function addVideo(api, url) {
  const mux = api.client("video");
  const asset = await mux.assets.create({ input: [{ url }] });
  return asset.id;
}
