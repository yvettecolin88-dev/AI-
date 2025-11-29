import React, { useState, useRef, ChangeEvent, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { GoogleGenAI } from "@google/genai";

const App = () => {
  const [files, setFiles] = useState<File[]>([]);
  const [previews, setPreviews] = useState<string[]>([]);
  const [extractedText, setExtractedText] = useState<string>("");
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [showDisclaimer, setShowDisclaimer] = useState<boolean>(true);
  const [disclaimerCountdown, setDisclaimerCountdown] = useState<number>(5);
  const [customApiKey, setCustomApiKey] = useState<string>("");
  const [showSettings, setShowSettings] = useState<boolean>(false);
  
  // New State Variables
  const [outputFormat, setOutputFormat] = useState<'txt' | 'word' | 'pdf'>('txt');
  const [apiStatus, setApiStatus] = useState<'checking' | 'available' | 'exhausted' | 'error' | 'unknown'>('unknown');

  const fileInputRef = useRef<HTMLInputElement>(null);

  // Disclaimer countdown timer
  useEffect(() => {
    if (showDisclaimer && disclaimerCountdown > 0) {
      const timer = setTimeout(() => {
        setDisclaimerCountdown((prev) => prev - 1);
      }, 1000);
      return () => clearTimeout(timer);
    }
  }, [showDisclaimer, disclaimerCountdown]);

  // API Status Check
  useEffect(() => {
    const checkQuota = async () => {
      const apiKey = customApiKey.trim() || process.env.API_KEY;
      if (!apiKey) {
        setApiStatus('error');
        return;
      }

      setApiStatus('checking');
      try {
        const ai = new GoogleGenAI({ apiKey });
        // Make a lightweight call to check validity/quota
        await ai.models.countTokens({ 
          model: 'gemini-2.5-flash', 
          contents: { parts: [{ text: 'ping' }] } 
        });
        setApiStatus('available');
      } catch (err: any) {
        console.error("API Check Error:", err);
        const errString = JSON.stringify(err) + (err.message || "");
        if (errString.includes("429") || errString.includes("RESOURCE_EXHAUSTED")) {
          setApiStatus('exhausted');
        } else {
          setApiStatus('error');
        }
      }
    };

    // Debounce the check slightly
    const timeout = setTimeout(checkQuota, 500);
    return () => clearTimeout(timeout);
  }, [customApiKey]);

  // Handle file selection
  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      const newFiles = Array.from(e.target.files);
      
      const validFiles = newFiles.filter(file => 
        file.type.startsWith('image/') || file.type === 'application/pdf'
      );
      
      if (validFiles.length !== newFiles.length) {
        setError("部分文件因格式不支持（非图片或PDF）而被跳过。");
      } else {
        setError(null);
      }

      setFiles(prev => [...prev, ...validFiles]);

      const newPreviews = validFiles.map(file => URL.createObjectURL(file));
      setPreviews(prev => [...prev, ...newPreviews]);
    }
  };

  const removeFile = (index: number) => {
    const newFiles = [...files];
    const newPreviews = [...previews];
    URL.revokeObjectURL(newPreviews[index]);
    newFiles.splice(index, 1);
    newPreviews.splice(index, 1);
    setFiles(newFiles);
    setPreviews(newPreviews);
  };

  const fileToGenerativePart = async (file: File) => {
    const base64EncodedDataPromise = new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const result = reader.result as string;
        resolve(result.split(',')[1]);
      };
      reader.readAsDataURL(file);
    });

    return {
      inlineData: {
        data: await base64EncodedDataPromise,
        mimeType: file.type,
      },
    };
  };

  const handleExtract = async () => {
    if (files.length === 0) return;

    if (apiStatus === 'exhausted') {
      setError("当前 API 配额已耗尽，请更换 API Key 后重试。");
      setShowSettings(true);
      return;
    }

    const apiKey = customApiKey.trim() || process.env.API_KEY;
    if (!apiKey) {
      setError("未找到有效的 API Key。请在设置中输入您的 Gemini API Key。");
      return;
    }

    setIsLoading(true);
    setError(null);
    setExtractedText("");

    try {
      const ai = new GoogleGenAI({ apiKey });
      const parts = await Promise.all(files.map(fileToGenerativePart));
      
      const response = await ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: {
          parts: [
            ...parts,
            { text: "请精准提取这些文件（图片或PDF文档）中的所有文字。如果有多份文件，请按顺序将它们视为同一份资料的连续部分，并将内容合并。请直接输出提取的纯文本内容，不要添加 markdown 代码块标记（如 ```）或任何开场白/结束语。保持段落结构清晰。" }
          ]
        }
      });

      const text = response.text;
      if (text) {
        setExtractedText(text);
      } else {
        setError("未能提取到文字。文件可能不清晰或不包含可识别的文字。");
      }
    } catch (err: any) {
      console.error("Error extracting text:", err);
      let errorMsg = `提取失败: ${err.message || "发生未知错误"}`;
      const errString = JSON.stringify(err);
      if (
        errString.includes("429") || 
        errString.includes("quota") || 
        errString.includes("RESOURCE_EXHAUSTED") ||
        (err.message && (err.message.includes("429") || err.message.includes("quota")))
      ) {
        setApiStatus('exhausted');
        errorMsg = "API 调用配额已耗尽 (Error 429)。请在上方“设置”中输入您自己的 API Key。";
        setShowSettings(true);
      }
      setError(errorMsg);
    } finally {
      setIsLoading(false);
    }
  };

  const handleDownload = () => {
    if (!extractedText) return;

    if (outputFormat === 'pdf') {
      // For PDF, we use the browser's native print capability for best font rendering
      const printWindow = window.open('', '_blank');
      if (printWindow) {
        printWindow.document.write(`
          <html>
            <head>
              <title>提取结果 - PDF预览</title>
              <style>
                body { font-family: "Microsoft YaHei", sans-serif; padding: 40px; line-height: 1.6; white-space: pre-wrap; }
              </style>
            </head>
            <body>
              ${extractedText}
              <script>
                window.onload = function() { window.print(); }
              </script>
            </body>
          </html>
        `);
        printWindow.document.close();
      }
      return;
    }

    if (outputFormat === 'word') {
      // Generate a simple HTML-based DOC file (Word interprets HTML gracefully)
      const header = "<html xmlns:o='urn:schemas-microsoft-com:office:office' " +
            "xmlns:w='urn:schemas-microsoft-com:office:word' " +
            "xmlns='http://www.w3.org/TR/REC-html40'>" +
            "<head><meta charset='utf-8'><title>Export HTML to Word Document with JavaScript</title>" +
            "<style>body { font-family: 'Microsoft YaHei', sans-serif; white-space: pre-wrap; }</style></head><body>";
      const footer = "</body></html>";
      const sourceHTML = header + extractedText.replace(/\n/g, '<br/>') + footer;
      
      const blob = new Blob([sourceHTML], { type: 'application/msword;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "提取结果.doc";
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      return;
    }

    // Default TXT download
    const blob = new Blob([extractedText], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "提取结果.txt";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen p-4 sm:p-8 flex flex-col items-center relative">
      
      {/* Disclaimer Modal */}
      {showDisclaimer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-300">
          <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full p-8 relative">
            <div className="text-center mb-6">
              <div className="w-16 h-16 bg-blue-100 rounded-full flex items-center justify-center mx-auto mb-4">
                <span className="text-3xl">🛡️</span>
              </div>
              <h2 className="text-2xl font-bold text-gray-800">使用声明</h2>
            </div>
            
            <div className="space-y-4 text-gray-600 text-sm leading-relaxed mb-8">
              <p>欢迎使用本工具。在开始之前，请您知悉：</p>
              <ul className="list-disc pl-5 space-y-2">
                <li>本工具<strong>仅供学习交流使用</strong>。</li>
                <li>特别设计用于辅助<strong>护理学科目</strong>的资料数字化整理与文字提取。</li>
                <li>请勿将本工具用于任何商业用途。</li>
                <li>请勿上传包含个人隐私（如病历号、身份证号等）的敏感图片或文档。</li>
              </ul>
            </div>

            <button
              onClick={() => setShowDisclaimer(false)}
              disabled={disclaimerCountdown > 0}
              className={`w-full py-3.5 rounded-xl font-medium shadow-lg transition-all ${
                disclaimerCountdown > 0 
                  ? "bg-gray-400 text-gray-100 cursor-not-allowed"
                  : "bg-gradient-to-r from-blue-600 to-indigo-600 text-white hover:shadow-xl hover:scale-[1.02] active:scale-95"
              }`}
            >
              {disclaimerCountdown > 0 ? `请阅读 (${disclaimerCountdown}s)` : "我已阅读并同意"}
            </button>
          </div>
        </div>
      )}

      <header className="mb-8 text-center w-full max-w-4xl relative">
        <h1 className="text-3xl font-bold text-gray-800 flex items-center justify-center gap-2">
          <span>📄</span> AI 资料转文字助手
        </h1>
        <p className="text-gray-600 mt-2">上传多张图片或PDF，一键智能提取文字并生成文档</p>
        
        <div className="mt-4 flex flex-col items-center justify-center">
          <button 
            onClick={() => setShowSettings(!showSettings)}
            className="text-sm text-blue-600 hover:text-blue-700 flex items-center gap-1 font-medium px-3 py-1 rounded-full hover:bg-blue-50 transition-colors"
          >
            ⚙️ {showSettings ? "收起设置" : "设置 API Key"}
          </button>
          
          {showSettings && (
            <div className="mt-3 w-full max-w-md animate-in fade-in slide-in-from-top-2 duration-200">
              <input
                type="password"
                value={customApiKey}
                onChange={(e) => setCustomApiKey(e.target.value)}
                placeholder="输入您的 Google Gemini API Key (留空则使用默认)"
                className="w-full px-4 py-2 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none shadow-sm"
              />
              <p className="text-xs text-gray-400 mt-1 text-left px-1">
                * 您的 Key 仅在本地使用，用于解决配额不足问题。
              </p>
            </div>
          )}

          {/* API Status Indicator */}
          <div className="mt-3 flex items-center gap-2 text-sm font-medium">
            <span className="text-gray-500">API 状态:</span>
            {apiStatus === 'checking' && <span className="text-blue-500 flex items-center gap-1"><span className="animate-pulse">●</span> 检测中...</span>}
            {apiStatus === 'available' && <span className="text-green-600 flex items-center gap-1">✅ 正常 (额度可用)</span>}
            {apiStatus === 'exhausted' && <span className="text-red-500 flex items-center gap-1">⚠️ 额度已耗尽 (请更换Key)</span>}
            {apiStatus === 'error' && <span className="text-red-500 flex items-center gap-1">❌ 配置错误</span>}
            {apiStatus === 'unknown' && <span className="text-gray-400">待检测</span>}
          </div>
        </div>
      </header>

      <main className="w-full max-w-4xl bg-white rounded-2xl shadow-xl overflow-hidden">
        <div className="p-6 sm:p-8 space-y-8">
          
          {/* Upload Section */}
          <div 
            className="border-2 border-dashed border-blue-300 rounded-xl p-8 text-center hover:bg-blue-50 transition-colors cursor-pointer bg-blue-50/30"
            onClick={() => fileInputRef.current?.click()}
          >
            <input 
              type="file" 
              multiple 
              accept="image/*,application/pdf" 
              className="hidden" 
              ref={fileInputRef}
              onChange={handleFileChange}
            />
            <div className="flex flex-col items-center gap-3">
              <div className="w-12 h-12 bg-blue-100 text-blue-600 rounded-full flex items-center justify-center text-xl">
                ⬆️
              </div>
              <div>
                <p className="text-lg font-medium text-gray-700">点击此处上传文件</p>
                <p className="text-sm text-gray-500">支持 JPG, PNG, WEBP, PDF 格式</p>
              </div>
            </div>
          </div>

          {/* File Previews */}
          {files.length > 0 && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-semibold text-gray-700">已选文件 ({files.length})</h3>
                <button 
                  onClick={() => { setFiles([]); setPreviews([]); setExtractedText(""); }}
                  className="text-sm text-red-500 hover:text-red-600 font-medium"
                >
                  清空所有
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4">
                {previews.map((src, idx) => {
                  const isPdf = files[idx].type === 'application/pdf';
                  return (
                    <div key={idx} className="relative group aspect-[3/4] rounded-lg overflow-hidden border border-gray-200 shadow-sm bg-gray-100">
                      {isPdf ? (
                        <div className="w-full h-full flex flex-col items-center justify-center bg-red-50 text-red-500 p-2">
                          <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-10 h-10 mb-2">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m2.25 0H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z" />
                          </svg>
                          <span className="text-xs font-bold uppercase truncate max-w-full">PDF 文档</span>
                        </div>
                      ) : (
                        <img src={src} alt={`preview ${idx}`} className="w-full h-full object-cover" />
                      )}
                      
                      <button 
                        onClick={(e) => { e.stopPropagation(); removeFile(idx); }}
                        className="absolute top-2 right-2 bg-black/60 text-white rounded-full p-1 w-6 h-6 flex items-center justify-center text-xs opacity-0 group-hover:opacity-100 transition-opacity hover:bg-red-500"
                      >
                        ✕
                      </button>
                      <div className="absolute bottom-0 left-0 right-0 bg-black/50 text-white text-[10px] p-1 truncate px-2">
                        {files[idx].name}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Action Section */}
          <div className="flex flex-col items-center gap-4 pt-2">
            
            {/* Format Selection (Visible before extraction) */}
            <div className="flex items-center gap-3 bg-gray-50 px-4 py-2 rounded-lg border border-gray-200">
              <span className="text-sm font-medium text-gray-600">选择下载格式:</span>
              <div className="flex gap-2">
                {(['txt', 'word', 'pdf'] as const).map((fmt) => (
                  <button
                    key={fmt}
                    onClick={() => setOutputFormat(fmt)}
                    className={`px-3 py-1 text-sm rounded-md transition-all ${
                      outputFormat === fmt
                        ? "bg-white shadow-sm text-blue-600 font-bold ring-1 ring-blue-200"
                        : "text-gray-500 hover:text-gray-700 hover:bg-gray-200"
                    }`}
                  >
                    {fmt.toUpperCase()}
                  </button>
                ))}
              </div>
            </div>

            <button
              onClick={handleExtract}
              disabled={files.length === 0 || isLoading || apiStatus === 'exhausted'}
              className={`
                px-8 py-3 rounded-full font-semibold text-white shadow-lg transform transition-all
                ${files.length === 0 || apiStatus === 'exhausted'
                  ? "bg-gray-300 cursor-not-allowed" 
                  : isLoading 
                    ? "bg-blue-400 cursor-wait" 
                    : "bg-gradient-to-r from-blue-600 to-indigo-600 hover:scale-105 hover:shadow-xl active:scale-95"
                }
              `}
            >
              {isLoading ? (
                <span className="flex items-center gap-2">
                  <svg className="animate-spin h-5 w-5 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                  </svg>
                  正在智能识别中...
                </span>
              ) : apiStatus === 'exhausted' ? "额度已尽，请检查设置" : "开始提取文字 ✨"}
            </button>
          </div>

          {/* Error Message */}
          {error && (
            <div className="p-4 bg-red-50 border border-red-100 text-red-600 rounded-lg text-sm text-center">
              {error}
            </div>
          )}

          {/* Result Section */}
          {extractedText && (
            <div className="space-y-4 animate-in fade-in slide-in-from-bottom-4 duration-500">
              <div className="flex items-center justify-between border-t pt-8">
                <h3 className="font-semibold text-gray-700">识别结果</h3>
                <div className="flex gap-2">
                   <button 
                    onClick={() => navigator.clipboard.writeText(extractedText)}
                    className="px-3 py-1.5 text-sm text-gray-600 bg-gray-100 hover:bg-gray-200 rounded-md transition-colors"
                  >
                    复制
                  </button>
                  <button 
                    onClick={handleDownload}
                    className="px-3 py-1.5 text-sm text-white bg-green-600 hover:bg-green-700 rounded-md shadow-sm transition-colors flex items-center gap-1"
                  >
                    <span>⬇️</span> 下载 ({outputFormat.toUpperCase()})
                  </button>
                </div>
              </div>
              
              <div className="relative">
                <textarea
                  value={extractedText}
                  onChange={(e) => setExtractedText(e.target.value)}
                  className="w-full h-96 p-4 rounded-lg border border-gray-300 focus:ring-2 focus:ring-blue-500 focus:border-transparent font-mono text-sm leading-relaxed text-gray-700 resize-y shadow-inner bg-gray-50"
                  placeholder="提取的文字将显示在这里..."
                />
              </div>
            </div>
          )}
        </div>
      </main>
      
      <footer className="mt-8 text-gray-400 text-sm">
        技术支持：Gemini 2.5 Flash
      </footer>
    </div>
  );
};

const root = createRoot(document.getElementById("root")!);
root.render(<App />);
