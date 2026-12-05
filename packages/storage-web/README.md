# @rose/storage-web

`StorageAdapter` 端口的 IndexedDB 实现：首次打开时创建单一 object store，值以字符串存储（JSON 由调用方负责），`keys(prefix)` 支持存档槽位列表。

## 用法

```ts
import { IndexedDbStorage } from '@rose/storage-web';

const storage = new IndexedDbStorage({ databaseName: 'my-save-db' });
await storage.set('save:1', serializedSaveRecord);
```

键按用途划分命名空间（如 `save:auto`、`save:1`、`settings`）。
