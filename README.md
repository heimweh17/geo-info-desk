# Geo Info Desk

美国公开数据的地图实验室。当前首版有三个可操作专题：2025 Census 重名地点、USGS 过去七天地震、2025 SEC 球员家乡。总览页用于进入各专题；地图组件、列表与筛选交互共用基础代码，每个专题有独立的数据口径。

## 本地运行

项目是静态页面，无需 npm 安装。从仓库根目录运行：

```powershell
python -m http.server 8000
```

然后访问 `http://localhost:8000/`。需联网加载 Leaflet、OpenStreetMap 底图与 USGS 实时 feed。Census 和 SEC 数据已生成并提交在 `public/data/`，离线时仍可读取本地数据，但底图需要网络。

## 更新数据

```powershell
python scripts/build_places.py
python -m pip install pyarrow
python scripts/build_football.py
```

数据来源、口径及限制见 [docs/data-sources.md](docs/data-sources.md)。近期地震由浏览器在打开专题时获取，刷新页面即可重新加载。

## 后续方向

- 球员家乡：增加赛季切换、球员来源审计、缺失或歧义地名清单。
- FBS / P4 最近球队：定义基准地点与距离算法后生成全国分区。
- 球队领地：确定每周赛果来源、赛季初土地分配及转移规则后再做自动更新。
- 商店品牌方格、数据中心与行政边界比较：先核实覆盖率、许可与年份，再制作专题。
