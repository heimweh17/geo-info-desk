# 数据来源与口径

## 重名城市

来源：[美国人口普查局 2025 National Places Gazetteer](https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2025_Gazetteer/2025_Gaz_place_national.zip)。`python scripts/build_places.py` 下载原始 ZIP，从 `NAME` 中移除末尾的 `city`、`town`、`village`、`borough`、`CDP`、`municipality` 类型词，按基础名称分组。仅保留分布在至少两个州或地区的名称。地图上的“地点数”是 Census place 记录数，可能大于州数。同州出现的多个地点仍分别计数。原始数据覆盖建制地与人口普查指定地区；代表点不是行政边界，也不是人口加权中心。

输出文件 `public/data/repeated_places.json` 包含来源、年份、定义以及每组名称的州缩写和坐标。若要更新年份，需核对 Census 新版文件结构后修改脚本及页面口径。

## 近期地震

来源：[USGS Earthquake GeoJSON feed](https://earthquake.usgs.gov/earthquakes/feed/v1.0/geojson.php)，使用过去七天的全部事件。浏览器按震中经纬度矩形范围筛选美国及周边：18–72°N、170–60°W。这是展示范围，不等同于美国国界；可能包含加拿大、墨西哥和海域，也可能遗漏美国领地。震级与事件位置可能由 USGS 修订。页面不提供预警。

## SEC 球员家乡

来源：sportsdataverse 的 [2025 球员名单 CSV](https://github.com/sportsdataverse/cfbfastR-data/blob/master/rosters/csv/cfb_rosters_2025.csv) 和 [2025 球队资料 Parquet](https://github.com/sportsdataverse/cfbfastR-cfb-data/blob/main/cfb/cfb_teams/parquet/cfb_teams_2025.parquet)。构建命令：`python scripts/build_football.py`（需要 `pyarrow`）。名单中的 `home_city` / `home_state` / `home_country` 是家乡字段，与出生地、高中所在地不同。脚本只选 2025 年 SEC 球队，按球队及球员 ID 去重，将同城同州同国且坐标相同的球员聚合为地图点；不会在前端发布球员姓名。球队坐标采用资料中的主场 `latitude` / `longitude`。数据由第三方汇编，名单覆盖与坐标质量可能不同于学校官方名单。

页面的州内人数统计有坐标且 `home_country=USA`、`home_state=球队州` 的球员。平均数和中位数按每位有坐标球员的家乡点到主场的球面最短距离（英里）计算，并非实际旅行路线。缺失家乡或坐标的人不纳入距离统计，数量在页面披露。来源中非 `USA` 家乡记录都缺少可用经纬度，因此“包括非 USA 家乡”开关目前禁用；不能据此断言球队没有这类球员。`non_us_unmapped` 是来源国家/地区字段非 `USA` 且无坐标的记录数，可能包含美国领地。构建结果保存为 `public/data/sec_hometowns_2025.json`，因此无需浏览器调用第三方球员 API。

## 待评估专题

球队领地需要每周比赛结果与固定的初始分配规则，不能只凭示意图推算。FBS 最近球队、门店方格与数据中心专题也需要先核实覆盖率和使用许可。
