/**
 * 按规则重命名并归档发票文件
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// 计算文件哈希（用于检测重复）
function fileHash(filePath) {
  const content = fs.readFileSync(filePath);
  return crypto.createHash('md5').update(content).digest('hex');
}

// 格式化火车票文件名
function formatTrainFileName(dateStr) {
  if (!dateStr) return null;
  const [y, m, d] = dateStr.split('-');
  return `火车票${y}年${m}月${d}日.pdf`;
}

// 格式化滴滴发票文件名
function formatDidiFileName(monthStr) {
  if (!monthStr) return null;
  const [y, m] = monthStr.split('-');
  const monthNoZero = parseInt(m, 10).toString(); // 去掉前导零
  return `滴滴打车发票${y}年${monthNoZero}月.pdf`;
}

// 处理文件名冲突
function resolveConflict(targetDir, baseName, sourceHash, existingHashes) {
  const basePath = path.join(targetDir, baseName);

  // 检查是否存在完全相同的文件
  if (existingHashes.has(sourceHash)) {
    return { action: 'skip', reason: 'duplicate-content' };
  }

  // 检查文件是否存在
  if (!fs.existsSync(basePath)) {
    return { action: 'save', targetPath: basePath };
  }

  // 文件已存在但内容不同，追加序号
  let suffix = 1;
  const ext = path.extname(baseName);
  const nameWithoutExt = path.basename(baseName, ext);

  let targetPath = path.join(targetDir, `${nameWithoutExt}_${suffix}${ext}`);

  while (fs.existsSync(targetPath)) {
    const existingHash = fileHash(targetPath);
    if (existingHash === sourceHash) {
      return { action: 'skip', reason: 'duplicate-content' };
    }
    suffix++;
    targetPath = path.join(targetDir, `${nameWithoutExt}_${suffix}${ext}`);
  }

  return { action: 'save', targetPath };
}

// 重命名单个文件
function renameFile(invoiceData, outputDir, existingHashes) {
  const { sourcePath, type } = invoiceData;
  let fileName = null;

  if (type === 'train') {
    fileName = formatTrainFileName(invoiceData.date);
  } else if (type === 'didi') {
    fileName = formatDidiFileName(invoiceData.invoiceMonth);
  }

  // 日期缺失无法按规则命名时，用原始文件名 + 前缀兜底归档，供人工处理
  if (!fileName) {
    const origName = path.basename(sourcePath);
    fileName = `待处理_${origName}`;
  }

  const sourceHash = fileHash(sourcePath);
  const result = resolveConflict(outputDir, fileName, sourceHash, existingHashes);

  if (result.action === 'skip') {
    return {
      success: false,
      path: sourcePath,
      reason: result.reason,
    };
  }

  // 复制文件
  fs.copyFileSync(sourcePath, result.targetPath);
  existingHashes.add(sourceHash);

  return {
    success: true,
    sourcePath,
    targetPath: result.targetPath,
    fileName,
  };
}

// 批量重命名
function renameAll(invoiceDataList, options) {
  const { outputDir } = options;
  const existingHashes = new Set();

  // 先扫描输出目录中已有的文件
  if (fs.existsSync(outputDir)) {
    fs.readdirSync(outputDir)
      .filter(f => f.endsWith('.pdf'))
      .forEach(f => {
        try {
          existingHashes.add(fileHash(path.join(outputDir, f)));
        } catch (e) {
          // 忽略
        }
      });
  }

  const success = [];
  const skipped = [];

  for (const invoiceData of invoiceDataList) {
    const result = renameFile(invoiceData, outputDir, existingHashes);
    if (result.success) {
      success.push(result);
      // 把归档路径写回数据
      invoiceData.archivePath = result.targetPath;
      invoiceData.archiveFileName = result.fileName;
    } else {
      skipped.push(result);
    }
  }

  return { success, skipped };
}

module.exports = {
  formatTrainFileName,
  formatDidiFileName,
  renameFile,
  renameAll,
  fileHash,
};
