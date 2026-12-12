# 地球贴图致谢 · Earth texture credits

原始影像获取于 2026-12-12。五张贴图沿用 2:1 等距圆柱投影，为移动端缩放并转为 WebP。云层透明度和地形、水面贴图供动画着色使用。

| 文件 | NASA 来源与原图尺寸 | WebP 尺寸与处理 | 致谢 |
| --- | --- | --- | --- |
| `day.webp` | [Blue Marble: Next Generation，2004 年 9 月地形与水深合成图](https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/base-topography-bathymetry/) · [5400 × 2700 JPEG](https://assets.science.nasa.gov/content/dam/science/esd/eo/images/bmng/bmng-topography-bathymetry/september/world.topo.bathy.200409.3x5400x2700.jpg) | 3072 × 1536，缩放彩色日面 | NASA Earth Observatory、NASA Goddard Space Flight Center、Reto Stöckli |
| `night.webp` | [Black Marble 2016 灰度夜光图](https://science.nasa.gov/earth/earth-observatory/earth-at-night/maps/) · [3600 × 1800 JPEG](https://assets.science.nasa.gov/content/dam/science/esd/eo/images/imagerecords/144000/144897/BlackMarble_2016_01deg_gray.jpg) | 2048 × 1024，缩放灰度夜光 | NASA Earth Observatory、Joshua Stevens、Miguel Román 与 NASA GSFC 的 Suomi NPP VIIRS 团队 |
| `water.webp` | [Blue Marble 水深图](https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/topography-bathymetry-maps/#bathymetry) · [5400 × 2700 GeoTIFF](https://assets.science.nasa.gov/content/dam/science/esd/eo/images/bmng/bathymetry/gebco_08_rev_bath_5400x2700.tif) | 1600 × 800，海平面以下设为白色，陆地设为黑色，缩放后无损编码 | Jesse Allen、NASA Earth Observatory、GEBCO 与 British Oceanographic Data Centre |
| `normal.webp` | [Blue Marble 地形高程图](https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/topography-bathymetry-maps/#topography) · [5400 × 2700 GeoTIFF](https://assets.science.nasa.gov/content/dam/science/esd/eo/images/bmng/topography/gebco_08_rev_elev_5400x2700.tif) | 1024 × 512，由缩放和平滑后的高程图求差分生成 RGB 切线空间法线，经度首尾相接，无损编码 | Jesse Allen、NASA Earth Observatory、GEBCO 与 British Oceanographic Data Centre |
| `clouds.webp` | [Visible Earth · Blue Marble: Clouds](https://visibleearth.nasa.gov/images/57747/blue-marble-clouds) · [2048 × 1024 JPEG](https://eoimages.gsfc.nasa.gov/images/imagerecords/57000/57747/cloud_combined_2048.jpg) | 1024 × 512 RGBA，云图灰度写入白色纹理的透明度通道 | NASA Goddard Space Flight Center、Reto Stöckli、Robert Simmon 与 MODIS 团队 |

NASA 旧版云图下载地址访问超时，本次从公开存档读取同名原始影像的副本。源文件 SHA-256 为 `daddaad84d7a33bbbc86cdda3f591099f57cee8607b7bcf3b67eb7e4f7a1c793`，与存档清单一致。 [NASA 影像说明](https://science.nasa.gov/earth/earth-observatory/the-blue-marble-true-color-global-imagery-at-1km-resolution/) · [存档影像](https://api.github.com/repos/Depal-Jakub/orbital-bloom/git/blobs/86d8b2d16dbafbcb1aa5cd996cbab2b0afc9606b) · [存档来源及校验值](https://github.com/Depal-Jakub/orbital-bloom/blob/main/ASSET_INVENTORY.md#clouds)

感谢 NASA Earth Observatory / Visible Earth 和 NASA Goddard Space Flight Center 提供影像，感谢 GEBCO 与 British Oceanographic Data Centre 提供地形及水深资料。贴图用于地球动画。NASA 与 GEBCO 的署名仅说明数据来源。 [NASA 影像复用指引](https://science.nasa.gov/earth/faq/) · [GEBCO 资料使用条款](https://www.gebco.net/data-products/gridded-bathymetry/terms-of-use)
