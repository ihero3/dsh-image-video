/** Workbench copy: every string the right-pane surface renders. */

/** Locale keys the workbench renders. */
export type WorkbenchLocaleKey =
  | 'templateQuickImage'
  | 'templateQuickVideo'
  | 'templateStoryboard'
  | 'templateCover'
  | 'templateProductionLine'
  | 'resourceReference'
  | 'resourceUseSelected'
  | 'resourceClear'
  | 'importFiles'
  | 'importDone'
  | 'importUnsupported'
  | 'importNoProject'
  | 'importSkippedDetail'
  | 'generateReferenceNone'
  | 'generateUseSelected'
  | 'generateClearReference'
  | 'referenceAsset'
  | 'refZoom'
  | 'generateHeading'
  | 'generatePromptLabel'
  | 'generatePromptPlaceholder'
  | 'generateBlockRewriting'
  | 'generateBlockNoEpisode'
  | 'generateBlockNoPrompt'
  | 'generateImage'
  | 'generateVideo'
  | 'generating'
  | 'generateCancel'
  | 'generateCancelling'
  | 'generateCancelled'
  | 'generateCannotCancel'
  | 'generateDone'
  | 'generateFailed'
  | 'generateRetrievalFailed'
  | 'generateNeedsProject'
  | 'tabTitle'
  | 'guideDescription'
  | 'sectionProject'
  | 'projectNone'
  | 'projectSyncPaneTitle'
  | 'projectSyncDesc'
  | 'projectSyncNoProject'
  | 'projectSyncSignedOut'
  | 'projectSyncRefresh'
  | 'projectSyncUnlinked'
  | 'projectSyncRemoteAhead'
  | 'projectSyncBase'
  | 'projectSyncNoBase'
  | 'projectSyncPush'
  | 'projectSyncPushHint'
  | 'projectSyncPull'
  | 'projectSyncPushed'
  | 'projectSyncUpToDate'
  | 'projectSyncRevisionSelected'
  | 'projectSyncPulled'
  | 'projectSyncConflictTitle'
  | 'projectSyncYours'
  | 'projectSyncTheirs'
  | 'projectSyncDiffToggle'
  | 'projectSyncDiffMissing'
  | 'projectSyncDiffTruncated'
  | 'projectSyncDiffEmpty'
  | 'projectSyncOverride'
  | 'projectSyncPullRedo'
  | 'projectSyncSaveAs'
  | 'projectSyncMissing'
  | 'projectSyncMissingHint'
  | 'projectSyncPackageDir'
  | 'projectSyncInspect'
  | 'projectSyncImportPackage'
  | 'projectSyncPackageDone'
  | 'projectSyncRevisions'
  | 'projectSyncRevisionsEmpty'
  | 'projectSyncError'
  | 'projectSyncErrorLine'
  | 'projectSyncErrNetwork'
  | 'projectSyncErrConflict'
  | 'projectSyncErrTooLarge'
  | 'projectSyncErrForbidden'
  | 'projectSyncErrUserNotFound'
  | 'projectSyncErrProjectNotFound'
  | 'projectSyncErrMissingField'
  | 'projectSyncErrInvalidField'
  | 'projectSyncErrInternal'
  | 'projectSyncClose'
  | 'projectSyncColField'
  | 'projectSyncColYours'
  | 'projectSyncColTheirs'
  | 'projectSyncCounts'
  | 'projectSyncBusy'
  | 'projectMediaTitle'
  | 'projectMediaDesc'
  | 'projectMediaNeedLink'
  | 'projectMediaEmpty'
  | 'projectMediaUnplayable'
  | 'projectMediaUpload'
  | 'projectMediaUploading'
  | 'projectMediaUploaded'
  | 'projectMediaDuplicate'
  | 'projectMediaCloud'
  | 'projectMediaNone'
  | 'projectMediaOpen'
  | 'projectMediaCopy'
  | 'projectMediaCopied'
  | 'projectMediaDelete'
  | 'projectMediaDeleted'
  | 'projectMediaErrQuota'
  | 'projectMediaErrTooLarge'
  | 'projectMediaErrBadName'
  | 'projectMediaErrNotUploaded'
  | 'projectMediaErrStorageUnavailable'
  | 'projectMediaErrorLine'
  | 'projectMediaErrNotFound'
  | 'projectMediaErrForbidden'
  | 'saveSaved'
  | 'saveSaving'
  | 'saveDirty'
  | 'saveFailed'
  | 'modeQuick'
  | 'modeScript'
  | 'scriptTabRoles'
  | 'scriptTabScenes'
  | 'scriptTabCostumes'
  | 'scriptTabProps'
  | 'scriptTabSplit'
  | 'scriptTabExtract'
  | 'scriptTabVoice'
  | 'scriptTabMotion'
  | 'extractKindLabel'
  | 'extractCostumeTitle'
  | 'extractCostumeDesc'
  | 'extractCandidates'
  | 'extractRoleTitle'
  | 'extractRoleDesc'
  | 'extractSceneTitle'
  | 'extractSceneDesc'
  | 'extractPropTitle'
  | 'extractPropDesc'
  | 'voicePanelTitle'
  | 'voicePanelDesc'
  | 'voiceExtractPromptLabel'
  | 'voiceExtractPromptPlaceholder'
  | 'voiceExtractRun'
  | 'voiceCardsTitle'
  | 'voiceCardsDesc'
  | 'voiceCardsEmpty'
  | 'voiceCardAdd'
  | 'voiceCardUntitled'
  | 'voiceCardName'
  | 'voiceCardPrompt'
  | 'voiceCardPromptPlaceholder'
  | 'voiceCardVoice'
  | 'voiceCardDefaultVoice'
  | 'voiceCardSpeed'
  | 'voiceCardPitch'
  | 'voiceCardEmotion'
  | 'voiceCardEmotionPlaceholder'
  | 'voiceEmotionCalm'
  | 'voiceEmotionExcited'
  | 'voiceEmotionSad'
  | 'voiceEmotionAngry'
  | 'voiceEmotionGentle'
  | 'voiceEmotionTense'
  | 'voiceEmotionNarration'
  | 'voiceCardRefAudio'
  | 'voiceCardRefAudioPlaceholder'
  | 'voiceCardRefPick'
  | 'voiceCardPreviewLabel'
  | 'voiceCardRegister'
  | 'voiceCardRegistering'
  | 'voiceCardRegistered'
  | 'voiceCardRegisterNeedsProject'
  | 'voiceCardSave'
  | 'voiceCardSaved'
  | 'voiceCardSynthesize'
  | 'voiceCardSynthesizing'
  | 'voiceCardSynthesized'
  | 'motionPanelTitle'
  | 'motionPanelDesc'
  | 'motionExtractPromptLabel'
  | 'motionExtractPromptPlaceholder'
  | 'motionExtractRun'
  | 'motionCardsTitle'
  | 'motionCardsDesc'
  | 'motionCardsEmpty'
  | 'motionCardAdd'
  | 'motionCardUntitled'
  | 'motionCardName'
  | 'motionCardPreset'
  | 'motionCardNote'
  | 'motionCardNotePlaceholder'
  | 'motionCardSave'
  | 'motionCardSaved'
  | 'motionPresetPush'
  | 'motionPresetPull'
  | 'motionPresetPanLeft'
  | 'motionPresetPanRight'
  | 'motionPresetTiltUp'
  | 'motionPresetTiltDown'
  | 'motionPresetOrbit'
  | 'motionPresetHold'
  | 'motionPresetCustom'
  | 'motionFramesTitle'
  | 'motionFrameAdd'
  | 'motionFramesEmpty'
  | 'motionFrameTime'
  | 'motionFrameScale'
  | 'motionCompiledPrompt'
  | 'extractRun'
  | 'extractRunning'
  | 'extractSource'
  | 'extractSourceWithFiles'
  | 'extractNeedsScript'
  | 'extractNeedsModel'
  | 'extractNeedsProject'
  | 'extractEmpty'
  | 'extractAdd'
  | 'extractAdded'
  | 'extractExisting'
  | 'promptLibraryScopeLabel'
  | 'promptLibraryScopeAll'
  | 'promptLibraryScopeEpisode'
  | 'promptLibraryScopeProject'
  | 'promptLibraryScopeHint'
  | 'promptLibraryAssignEpisode'
  | 'promptLibraryAssigned'
  | 'promptLibraryEpisodeSaved'
  | 'promptLibraryEpisodeNeedsOne'
  | 'extractAddLibrary'
  | 'extractAddBoth'
  | 'extractAddedLibrary'
  | 'roleCardDefault'
  | 'roleCardGenerateImage'
  | 'roleCardGeneratePrompt'
  | 'roleCardPromptGenerating'
  | 'roleCardPromptSaved'
  | 'roleCardPromptAutoSaved'
  | 'roleCardPromptSaveFailed'
  | 'roleCardPromptAddLibrary'
  | 'roleCardPromptAddLibrarySaved'
  | 'roleCardImportLibrary'
  | 'roleCardImportLibraryHint'
  | 'modulePipeline'
  | 'moduleEpisode'
  | 'moduleEpisodeDesc'
  | 'modulePipelineDesc'
  | 'scriptStepPlan'
  | 'scriptStepScript'
  | 'scriptStepSplit'
  | 'scriptStepStoryboard'
  | 'scriptStepNow'
  | 'scriptStepDone'
  | 'scriptStepJump'
  | 'scriptStepHintScript'
  | 'scriptStepHintSplit'
  | 'scriptStepHintStoryboard'
  | 'scriptStepAllDone'
  | 'scriptTextModel'
  | 'scriptTextModelEmpty'
  | 'scriptDirectorSkill'
  | 'scriptSplit'
  | 'scriptSplitting'
  | 'scriptSplitHint'
  | 'episodeScriptJump'
  | 'episodeScriptAll'
  | 'scriptSplitNeedsModel'
  | 'scriptSplitNeedsScript'
  | 'scriptSplitDone'
  | 'scriptSplitFailed'
  | 'scriptSegmentCount'
  | 'scriptSegmentCountHint'
  | 'scriptSplitCountInvalid'
  | 'scriptModelsFailed'
  | 'loginThreeView'
  | 'welcomeUser'
  | 'moduleQuick'
  | 'moduleQuickDesc'
  | 'moduleCollapse'
  | 'moduleExpand'
  | 'modeWorkflow'
  | 'modeTimeline'
  | 'paneAssets'
  | 'paneResources'
  | 'paneResourcesNamed'
  | 'panePreview'
  | 'paneTasks'
  | 'backgroundJobsSection'
  | 'backgroundActive'
  | 'backgroundActiveHint'
  | 'paneHealth'
  | 'healthChecking'
  | 'healthFailed'
  | 'panePlanned'
  | 'newProject'
  | 'createNeedsName'
  | 'projectNamePlaceholder'
  | 'create'
  | 'remove'
  | 'confirmRemove'
  | 'refresh'
  | 'refreshAssetsDone'
  | 'noOutputs'
  | 'noAssets'
  | 'previewEmpty'
  | 'previewExpand'
  | 'previewShrink'
  | 'previewPlay'
  | 'refPreview'
  | 'busy'
  | 'failed'
  | 'hostRpcNotReady'
  | 'noTasks'
  | 'registerAsAsset'
  | 'statusQueued'
  | 'statusRunning'
  | 'statusSucceeded'
  | 'statusFailed'
  | 'statusCancelled'
  | 'cancelTask'
  | 'retryTask'
  | 'retryTaskUnavailable'
  | 'errBackgroundJobCancelled'
  | 'errBackgroundJobMissing'
  | 'errBackgroundJobFailed'
  | 'errMediaTaskCancelled'
  | 'errMediaTaskMissing'
  | 'errMediaTaskFailed'
  | 'pipelineJobMissing'
  | 'pipelineRefreshFailedNotice'
  | 'pipelineBatchDonePartial'
  | 'pipelineBatchDoneSummary'
  | 'pipelineRefsNotLinked'
  | 'pipelineRefsLinked'
  | 'pipelineRefsNoNeed'
  | 'pipelineEnrichFailed'
  | 'cloudExportNeedSync'
  | 'cloudExportNotSignedIn'
  | 'cloudExportListFailed'
  | 'cloudExportNoVideo'
  | 'reviewLinkNeedSignIn'
  | 'reviewShareLimitReached'
  | 'reviewRenderTimeout'
  | 'roleCardNoImagePath'
  | 'roleCardRefPathPlaceholder'
  | 'framesNoneGenerated'
  | 'cloudRevisionLoadFailed'
  | 'timelineDefaultName'
  | 'workflowDefaultName'
  | 'workflowEpisodeDefaultName'
  | 'publishExitsNeedSignIn'
  | 'workflowInvalidJson'
  | 'workflowMustBeObject'
  | 'workflowUnsupportedVersion'
  | 'workflowNeedsNodesEdges'
  | 'pipelineFallbackShot'
  | 'pipelineDeliverName'
  | 'voiceLongTaskTimeout'
  | 'voiceTaskStatus'
  | 'voiceSampleReadFailed'
  | 'draftImportInterrupted'
  | 'skillPackDefaultName'
  | 'hostErrNotSignedInCloudSkills'
  | 'hostErrNotSignedInCloudSync'
  | 'hostErrNotSignedInReview'
  | 'hostErrNoTextModelService'
  | 'hostErrNoTextModelSplit'
  | 'hostErrSelectTextModel'
  | 'hostErrScriptOrBriefRequired'
  | 'hostErrGatewayCredentialsUnavailable'
  | 'hostErrNoTextModelForSkill'
  | 'hostErrConfigureTextModelStoryboard'
  | 'hostErrSelectTextModelRewrite'
  | 'hostErrNoModelForReverse'
  | 'hostErrSelectTextModelExtract'
  | 'hostErrSelectTextModelAuto'
  | 'hostErrSelectTextModelRefine'
  | 'hostErrNoTextModelRefine'
  | 'hostErrConfigureTextModelFrames'
  | 'hostErrScriptOrBriefForPlan'
  | 'hostErrEpisodeSaveFailed'
  | 'hostErrModelNoEpisodePlan'
  | 'hostErrTaskNotFound'
  | 'hostErrTaskCancelled'
  | 'hostErrModelNoStoryboard'
  | 'hostErrModelNoShots'
  | 'hostErrModelNoShot'
  | 'hostErrLocalReplanNeedsStoryboard'
  | 'hostErrReviewNoProxyPath'
  | 'hostErrReviewNeedsVideo'
  | 'hostErrRenderNotReviewPackage'
  | 'hostErrReviewNoFinishedPackage'
  | 'hostErrReviewNotesInvalidJson'
  | 'hostErrImportInvalidJson'
  | 'hostErrNoSubtitleTrack'
  | 'hostErrSrtNoCues'
  | 'hostErrNoStableBeat'
  | 'hostErrCloudMediaOutputScope'
  | 'hostErrBackgroundSchedulerMissing'
  | 'hostErrGenerationCancelled'
  | 'hostErrGenerationNoOutput'
  | 'hostErrGenerationAdapterMissing'
  | 'hostErrCropNeedsReference'
  | 'hostErrSkillSubmitNeedsTeam'
  | 'hostErrSkillSubmitEmpty'
  | 'hostErrSkillReviewDecision'
  | 'hostErrScriptImportDocxEmpty'
  | 'hostErrScriptImportPdfNoText'
  | 'hostErrScriptImportNoText'
  | 'defaultsEditHint'
  | 'defaultsStripHint'
  | 'defaultsGroupMode'
  | 'defaultsGroupImage'
  | 'defaultsGroupVideo'
  | 'defaultsGroupText'
  | 'defaultsGroupWatermark'
  | 'watermarkEnabled'
  | 'watermarkText'
  | 'watermarkTextHint'
  | 'watermarkTextPlaceholder'
  | 'watermarkNameRequired'
  | 'watermarkOn'
  | 'watermarkOff'
  | 'defaultWatermarkEnabled'
  | 'defaultWatermarkText'
  | 'defaultsTextModelHint'
  | 'defaultTextModel'
  | 'optModeText'
  | 'optModeImage'
  | 'optModeVideo'
  | 'optStylePhoto'
  | 'optStyleIllustration'
  | 'optStyle3d'
  | 'optStyleAnime'
  | 'optStyleInk'
  | 'defaultsSaved'
  | 'defaultsCancel'
  | 'defaultsSave'
  | 'defaultsEdit'
  | 'defaultsSourceOverride'
  | 'resourceUseUnit'
  | 'resourceUsedBy'
  | 'resourceUnused'
  | 'statusImportedIdle'
  | 'resourceMotionTrack'
  | 'paramTrack'
  | 'forceRemove'
  | 'hostHintRemote'
  | 'none'
  | 'defaultMediaMode'
  | 'defaultVideoDuration'
  | 'defaultVideoAspectRatio'
  | 'defaultVideoProvider'
  | 'defaultImageStyle'
  | 'defaultImageSize'
  | 'defaultImageProvider'
  | 'defaultImageModel'
  | 'defaultVideoModel'
  | 'defaultVideoResolution'
  | 'defaultImageResolution'
  | 'defaultsTitle'
  | 'exportResult'
  | 'exportFailed'
  | 'exportDone'
  | 'exportRunning'
  | 'exportCancel'
  | 'exportStart'
  | 'exportSpecHint'
  | 'ffmpegRecheck'
  | 'ffmpegOk'
  | 'stylePosition'
  | 'stylePositionTop'
  | 'stylePositionMiddle'
  | 'stylePositionBottom'
  | 'stylePositionBottomSafe'
  | 'styleColor'
  | 'styleFontSize'
  | 'playhead'
  | 'previewNote'
  | 'previewIdle'
  | 'burnSubtitles'
  | 'pickAsset'
  | 'timelineTitle'
  | 'subtitlePlaceholder'
  | 'timelineTotal'
  | 'clipDuration'
  | 'clipStart'
  | 'timelineEmpty'
  | 'timelineEmptyAction'
  | 'dropRejectSubtitle'
  | 'dropRejectAudio'
  | 'dropRejectImage'
  | 'dropRejectUnsupported'
  | 'addSubtitle'
  | 'addClip'
  | 'trackSubtitle'
  | 'trackAudio'
  | 'trackVideo'
  | 'templateReferenceRemake'
  | 'templateImageToVideo'
  | 'templateCopyToVideo'
  | 'templateApply'
  | 'templateTitle'
  | 'runArtifacts'
  | 'statusSkipped'
  | 'runSkippedNoExecutor'
  | 'runSkippedBlocked'
  | 'runNone'
  | 'runTitle'
  | 'runRetry'
  | 'runCancel'
  | 'runStart'
  | 'runDisabledBusy'
  | 'runDisabledEmpty'
  | 'runDisabledIssues'
  | 'issuePlanned'
  | 'issueCycle'
  | 'issueDangling'
  | 'issueSelfLoop'
  | 'issuePort'
  | 'issueRequired'
  | 'issueShot'
  | 'validationOk'
  | 'validationTitle'
  | 'issueFocusHint'
  | 'paneCanvas'
  | 'canvasEdgesCount'
  | 'canvasNodesCount'
  | 'canvasNodeLabel'
  | 'canvasNodeLabelHint'
  | 'canvasRefsTitle'
  | 'canvasRefsEmpty'
  | 'canvasRefsHint'
  | 'canvasRefRemove'
  | 'canvasPickPlaceholder'
  | 'canvasPickSearch'
  | 'canvasPickEmpty'
  | 'canvasPickAssetTitle'
  | 'canvasPickResourceTitle'
  | 'canvasPickNone'
  | 'canvasPickNoFile'
  | 'canvasPickClearQuery'
  | 'canvasPickHint'
  | 'canvasNoParams'
  | 'canvasGeneratePromptHint'
  | 'canvasEffectivePrompt'
  | 'canvasShotActiveFor'
  | 'canvasSelfLoop'
  | 'nodeCreativeInput'
  | 'nodeScript'
  | 'nodeStoryboard'
  | 'nodeAssetReference'
  | 'nodeResourceReference'
  | 'nodeMotionTrack'
  | 'nodeImageGenerate'
  | 'nodeVideoGenerate'
  | 'nodePreview'
  | 'nodePublishAsset'
  | 'nodeSubtitle'
  | 'nodeRender'
  | 'nodeLipSync'
  | 'nodeFaceSwap'
  | 'nodeVoiceSynthesize'
  | 'plannedLipSync'
  | 'plannedFaceSwap'
  | 'plannedVoice'
  | 'nodeExternal'
  | 'paramExternalClass'
  | 'paramExternalConfig'
  | 'externalNotRunnable'
  | 'canvasExternalTag'
  | 'canvasPalette'
  | 'canvasLibraryHint'
  | 'canvasLibraryEmpty'
  | 'canvasGroupInput'
  | 'canvasGroupStory'
  | 'canvasGroupGenerate'
  | 'canvasGroupFinishPlanned'
  | 'canvasNoExecutorTag'
  | 'canvasNoExecutorHint'
  | 'canvasGroupPlanned'
  | 'canvasOnboardingTitle'
  | 'canvasOnboardingHint'
  | 'canvasOnboardingBlank'
  | 'canvasOnboardingImport'
  | 'canvasOnboardingNodes'
  | 'canvasAutoLayout'
  | 'canvasQuickAdd'
  | 'canvasQuickAddHint'
  | 'canvasRunNodeShort'
  | 'canvasCached'
  | 'canvasProgress'
  | 'canvasLibraryToggle'
  | 'canvasDragHint'
  | 'canvasOutputPreview'
  | 'canvasAddToTimeline'
  | 'canvasAddToTimelineHint'
  | 'timelineOpenCanvas'
  | 'timelineOpenCanvasHint'
  | 'timelineOpenCanvasMissing'
  | 'retakeShot'
  | 'retakeShotMissing'
  | 'episodeAddToTimeline'
  | 'episodeAddToTimelineHint'
  | 'episodeAddTimelineDone'
  | 'timelineClipUpdates'
  | 'timelineClipUpdatesApply'
  | 'timelineClipUpdatesDone'
  | 'timelineSelect'
  | 'timelineDuplicate'
  | 'timelineDuplicateDone'
  | 'canvasCloseInspector'
  | 'canvasReplaceTemplate'
  | 'canvasReplaceImport'
  | 'canvasReplaceTitle'
  | 'canvasReplaceBody'
  | 'canvasReplaceConfirm'
  | 'canvasReplaceCancel'
  | 'workflowImportEpisode'
  | 'workflowImportEpisodeHint'
  | 'workflowImportEpisodeDone'
  | 'workflowImportEpisodeFailed'
  | 'workflowImportReplace'
  | 'modelDefaultTag'
  | 'modelDefaultHint'
  | 'canvasStatusEmpty'
  | 'canvasStatusPlannedOnly'
  | 'canvasAdd'
  | 'canvasParams'
  | 'canvasFit'
  | 'canvasEmpty'
  | 'canvasPlannedTag'
  | 'canvasAutoSave'
  | 'canvasLogs'
  | 'canvasMaximize'
  | 'canvasRestore'
  | 'paramBrief'
  | 'paramScript'
  | 'paramShots'
  | 'paramNote'
  | 'paramAsset'
  | 'paramResource'
  | 'paramPath'
  | 'paramShotId'
  | 'paramModel'
  | 'paramVoice'
  | 'paramSpeechInstruction'
  | 'paramSpeechSpeed'
  | 'paramPrompt'
  | 'paramPromptSkill'
  | 'paramRatio'
  | 'paramSize'
  | 'paramDuration'
  | 'paramResolution'
  | 'exportPreset'
  | 'exportPresetCustom'
  | 'exportPresetKeepRatio'
  | 'exportPresetSave'
  | 'exportPresetRemove'
  | 'exportPresetNamePlaceholder'
  | 'paramReferenceVideo'
  | 'paramCompare'
  | 'paramAssetName'
  | 'paramResourceName'
  | 'paramResourceDescription'
  | 'ratioSquare'
  | 'ratioPortrait'
  | 'ratioLandscape'
  | 'ratioVertical'
  | 'resolution480'
  | 'resolution768'
  | 'resolution2k'
  | 'resolution1080'
  | 'publishPlatform'
  | 'publishNone'
  | 'publishMeta'
  | 'publishTitle'
  | 'publishTitlePlaceholder'
  | 'publishDescription'
  | 'publishDescriptionPlaceholder'
  | 'publishTags'
  | 'publishTagsPlaceholder'
  | 'publishFiles'
  | 'publishOk'
  | 'publishSlices'
  | 'publishSlicesHint'
  | 'publishSlicesSubmitted'
  | 'publishSlicesNone'
  | 'publishSlicesFailed'
  | 'exportAll'
  | 'exportAllRunning'
  | 'exportAllHint'
  | 'exportAllQueued'
  | 'exportAllFailed'
  | 'exportAllNone'
  | 'reviewExport'
  | 'reviewExportHint'
  | 'reviewExportQueued'
  | 'reviewPackageReady'
  | 'reviewPackageNoSubtitle'
  | 'reviewUpload'
  | 'reviewUploading'
  | 'reviewUploadHint'
  | 'reviewUploaded'
  | 'reviewUploadNoSubtitle'
  | 'reviewUploadNotesSkipped'
  | 'reviewCopyLink'
  | 'reviewCopied'
  | 'reviewCopyFailed'
  | 'reviewNotes'
  | 'reviewNotesHint'
  | 'reviewNotesPlaceholder'
  | 'reviewNotesApply'
  | 'reviewNotesClose'
  | 'reviewNotesImported'
  | 'reviewNotesRejected'
  | 'reviewNotesBadge'
  | 'reviewBoardTitle'
  | 'reviewBoardPending'
  | 'reviewBoardResolvedCount'
  | 'reviewBoardOrphanCount'
  | 'reviewBoardPendingOnly'
  | 'reviewBoardShowAll'
  | 'reviewBoardEmpty'
  | 'reviewBoardOrphan'
  | 'reviewBoardShot'
  | 'reviewBoardWhole'
  | 'reviewBoardGoTo'
  | 'reviewBoardResolve'
  | 'reviewBoardReopen'
  | 'reviewBoardSaveFailed'
  | 'reviewBoardAllResolved'
  | 'reviewBoardResolvedNote'
  | 'resolutionDefault'
  | 'rename'
  | 'save'
  | 'cancel'
  | 'resourceNamePlaceholder'
  | 'notePlaceholder'
  | 'noResources'
  | 'addResource'
  | 'alreadyRegistered'
  | 'previewOutput'
  | 'outputMissing'
  | 'filterAll'
  | 'filterImage'
  | 'filterVideo'
  | 'filterAudio'
  | 'kindRole'
  | 'kindCostume'
  | 'kindScene'
  | 'kindProp'
  | 'kindBrand'
  | 'kindStyle'
  | 'kindVoice'
  | 'sectionEpisode'
  | 'episodeNone'
  | 'episodeNo'
  | 'episodeNoHint'
  | 'episodeNew'
  | 'episodeRename'
  | 'episodeRemove'
  // P2：删除二次确认（写明连带数量 + 不可恢复）、重复剧集合并去重
  | 'removeProjectConfirmTitle'
  | 'removeProjectConfirmBody'
  | 'removeEpisodeConfirmTitle'
  | 'removeEpisodeConfirmBody'
  | 'removeIrreversible'
  | 'removeConfirmYes'
  | 'removeConfirmNo'
  | 'dupeSeriesBadge'
  | 'dupeSeriesHint'
  | 'dupeSeriesMerge'
  | 'dupeSeriesMergeTitle'
  | 'dupeSeriesMergeBody'
  | 'dupeSeriesKeep'
  | 'dupeSeriesMergeDone'
  | 'dupeSeriesNoDupes'
  // P3：输出目录常驻状态 + 未设置的后果提示
  | 'outputDirChipUnset'
  | 'outputDirChipSet'
  | 'outputDirUnsetWarn'
  | 'outputDirWarnStay'
  | 'outputDirWarnEnter'
  | 'outputDirDialogTitle'
  | 'outputDirDialogHint'
  // 导演2：生视频连续性检查（非阻断提示）
  | 'continuityNoRef'
  | 'continuityMultiRole'
  | 'continuityRemind'
  | 'continuityHint'
  // 导演3：分镜节奏标记
  | 'beatTagLabel'
  | 'beatTagNone'
  | 'beatTagHook'
  | 'beatTagSuspense'
  | 'beatTagTwist'
  | 'beatTagClose'
  | 'beatTagHint'
  | 'rhythmMarkedCount'
  | 'rhythmNoHook'
  | 'rhythmNoClose'
  | 'rhythmDistribution'
  | 'episodeResourcesSelected'
  | 'episodeResourcesAll'
  | 'episodeResourcesAllHint'
  | 'episodeRefsHint'
  | 'episodeRefsEmpty'
  | 'episodeRefsBrowse'
  | 'episodeRefMissing'
  | 'episodeRefCategory'
  | 'episodeCategoryUngrouped'
  | 'episodeCategorySynced'
  | 'episodeAddResource'
  | 'episodeAddAsset'
  | 'episodeAssetTag'
  | 'episodeWorkspaceTitle'
  | 'episodeScriptSaved'
  | 'episodeScriptDirty'
  | 'episodeScriptSaving'
  | 'episodeScriptFailed'
  | 'episodeTotalDuration'
  | 'episodeCardTitle'
  | 'episodeCardHint'
  | 'episodeCardLogline'
  | 'episodeCardGoal'
  | 'episodeCardConflict'
  | 'episodeCardPayoff'
  | 'episodeCardHook'
  | 'episodeCardPaywall'
  | 'episodeCardFailed'
  | 'episodeOutlineTitle'
  | 'episodeOutlineHint'
  | 'episodeOutlineCount'
  | 'episodeOutlineSuggest'
  | 'episodeOutlineSuggesting'
  | 'episodeOutlineSuggested'
  | 'episodeOutlineGenerate'
  | 'episodeOutlineGenerating'
  | 'episodeOutlineGenerated'
  | 'episodeOutlineEmptyRows'
  | 'episodeOutlineFailed'
  | 'episodeOutlineNoModel'
  | 'episodeOutlineNoScript'
  | 'rhythmTitle'
  | 'rhythmRun'
  | 'rhythmRunning'
  | 'rhythmChecked'
  | 'rhythmEmpty'
  | 'rhythmWarn'
  | 'rhythmHint'
  | 'rhythmSkipped'
  | 'rhythmFailed'
  | 'sceneHeadingTitle'
  | 'sceneIntExt'
  | 'sceneUnset'
  | 'sceneInt'
  | 'sceneExt'
  | 'sceneIntExtValue'
  | 'sceneLocation'
  | 'sceneTimeOfDay'
  | 'sceneTimeDay'
  | 'sceneTimeNight'
  | 'sceneTimeDawn'
  | 'sceneTimeDusk'
  | 'sceneCharacters'
  | 'segmentTitle'
  | 'segmentAdd'
  | 'segmentEmpty'
  | 'segmentName'
  | 'segmentExpand'
  | 'segmentCollapse'
  | 'segmentPromptLabel'
  | 'segmentPromptPlaceholder'
  | 'segmentDurationLabel'
  | 'segmentSkillLabel'
  | 'segmentTextModel'
  | 'segmentVideoTooLong'
  | 'skillsPaneTitle'
  | 'skillsPaneDesc'
  | 'skillKindDirector'
  | 'skillKindReverse'
  | 'skillKindProduction'
  | 'skillKindStage'
  | 'skillKindDirectorDesc'
  | 'skillKindReverseDesc'
  | 'skillKindProductionDesc'
  | 'skillKindStageDesc'
  | 'skillImportLabel'
  | 'skillImportPlaceholder'
  | 'skillImportAction'
  | 'skillImportDone'
  | 'skillImportFailed'
  | 'skillBuiltin'
  | 'skillDisabled'
  | 'skillToggleOn'
  | 'skillToggleOff'
  | 'skillRemove'
  | 'skillReveal'
  | 'skillEmpty'
  | 'skillLoadFailed'
  | 'skillRemoveConfirm'
  | 'skillRemoved'
  | 'skillCreateToggle'
  | 'skillNameLabel'
  | 'skillNamePlaceholder'
  | 'skillDescriptionLabel'
  | 'skillDescriptionPlaceholder'
  | 'skillPromptLabel'
  | 'skillPromptPlaceholder'
  | 'skillSaveAction'
  | 'skillSaved'
  | 'skillBuiltinReadonly'
  | 'skillPackTitle'
  | 'skillPackDesc'
  | 'skillPackName'
  | 'skillPackVersion'
  | 'skillPackAuthor'
  | 'skillPackAuthorLine'
  | 'skillPackIncludeBuiltins'
  | 'skillPackExport'
  | 'skillPackExported'
  | 'skillPackSummary'
  | 'skillPackImportPlaceholder'
  | 'skillPackInspect'
  | 'skillPackDoImport'
  | 'skillPackConflicts'
  | 'skillPackChecksumBad'
  | 'skillPackImported'
  | 'skillPackCopied'
  | 'skillPackFailed'
  | 'skillCloudTab'
  | 'skillCloudDesc'
  | 'skillCloudPacksTitle'
  | 'skillCloudPacksDesc'
  | 'skillCloudEmpty'
  | 'skillCloudSync'
  | 'skillCloudSynced'
  | 'skillCloudFailed'
  | 'skillCloudSubscribed'
  | 'skillCloudOutdated'
  | 'skillCloudDefinitionsTitle'
  | 'skillCloudDefinitionsDesc'
  | 'skillCloudDefKindLabel'
  | 'skillCloudDefCategoryLabel'
  | 'skillCloudCategoryAll'
  | 'skillCloudDefSearchPlaceholder'
  | 'skillCloudDefEmpty'
  | 'skillCloudDefCount'
  | 'skillCloudDefMore'
  | 'skillCloudImportOne'
  | 'skillCloudImportedOne'
  | 'skillCloudImportedOneCopy'
  | 'skillCloudSubscribeFailed'
  | 'skillCloudSubmitLabel'
  | 'skillCloudSubmitPlaceholder'
  | 'skillCloudSubmitAction'
  | 'skillCloudSubmitDone'
  | 'skillCloudSubmitNoTeams'
  | 'skillCloudTeamsFailed'
  | 'skillCloudSubmitRejected'
  | 'skillCloudReviewTitle'
  | 'skillCloudReviewEmpty'
  | 'skillCloudReviewRefresh'
  | 'skillCloudReviewOpen'
  | 'skillCloudReviewClose'
  | 'skillCloudReviewApprove'
  | 'skillCloudReviewReject'
  | 'skillCloudReviewNote'
  | 'skillCloudReviewNoteRequired'
  | 'skillCloudReviewApproved'
  | 'skillCloudReviewRejectedDone'
  | 'skillCloudReviewFailed'
  | 'skillCloudReviewPending'
  | 'skillCloudReviewRejectedState'
  | 'skillCloudReviewSelf'
  | 'skillCloudReviewAuthorNote'
  | 'skillCloudPromote'
  | 'skillCloudPromoted'
  | 'skillCloudPromoteFailed'
  | 'skillsHint'
  | 'skillsRefresh'
  | 'skillInsert'
  | 'skillInsertHint'
  | 'quickTabProduce'
  | 'quickTabPrompt'
  // ---- 快速创作简化版（QUICK-CREATE-REDESIGN v1.2 §4）----
  | 'quickRefsLabel'
  | 'referenceImageTag'
  | 'quickRefsBase'
  | 'quickRefsAdd'
  | 'quickRefsEmptyHint'
  | 'quickAdvanced'
  | 'quickAdvancedDefaults'
  | 'quickAdvancedHint'
  | 'quickGenShortcut'
  | 'quickSkillLabel'
  | 'quickSkillNone'
  | 'promptSkillExpand'
  | 'promptSkillOptimize'
  | 'promptSkillVisualize'
  | 'promptSkillVideoAssist'
  | 'generateRewriteFailed'
  | 'generateRewriteEmpty'
  | 'generateRewriting'
  | 'generateUseSelectedImageHint'
  | 'generateUseSelectedVideoHint'
  | 'projectSyncPullHint'
  | 'projectSyncInspectHint'
  | 'projectSyncImportPackageHint'
  | 'skillImportNeedsSource'
  | 'skillImportEntryHint'
  | 'skillPackEntryHint'
  | 'skillCreateEntryHint'
  | 'skillPackInspectHint'
  | 'skillPackImportHint'
  | 'timelineAddClipHint'
  | 'timelineAddSubtitleHint'
  | 'timelineBatchSubtitlesHint'
  | 'timelineExportCancelHint'
  | 'voiceCloneNeedsSample'
  | 'episodeResourceNoPreview'
  | 'studioSkillLabel'
  | 'studioSources'
  | 'studioSourcesHint'
  | 'studioSourcesEmpty'
  | 'studioSourcesMissing'
  | 'studioSourceAsset'
  | 'studioSourceOutput'
  | 'studioSourceLimit'
  | 'studioAddSource'
  | 'studioAddUrl'
  | 'studioUrlLabel'
  | 'studioUrlPlaceholder'
  | 'studioUrlHint'
  | 'studioUrlInvalid'
  | 'studioUrlDuplicate'
  | 'studioRulesLabel'
  | 'studioRulesPlaceholder'
  | 'studioReaVideo'
  | 'studioReaVideoHint'
  | 'studioModelLabel'
  | 'studioModelEmpty'
  | 'studioExtractAction'
  | 'studioExtracting'
  | 'studioExtracted'
  | 'studioExtractFailed'
  | 'studioNoEpisode'
  | 'studioLoadFailed'
  | 'studioExtractCancelled'
  | 'studioExtractEmpty'
  | 'studioExtractPartial'
  | 'studioExtractCancel'
  | 'studioExtractingProgress'
  | 'studioCopied'
  | 'studioCopyFailed'
  | 'generatePromptAddLibrary'
  | 'promptLibraryPaneTitle'
  | 'promptLibraryDesc'
  | 'promptLibrarySearch'
  | 'promptLibraryAll'
  | 'promptLibraryNew'
  | 'promptLibraryRefresh'
  | 'promptLibraryEmpty'
  | 'promptLibraryFilteredEmpty'
  | 'promptLibraryApply'
  | 'promptLibraryApplyTitle'
  | 'promptLibraryDelete'
  | 'promptLibraryDeleteConfirm'
  | 'promptLibraryCancel'
  | 'promptLibraryConfirm'
  | 'promptLibrarySave'
  | 'promptLibrarySaved'
  | 'promptLibraryAdded'
  | 'promptLibraryRemoved'
  | 'promptLibraryLoadFailed'
  | 'promptLibrarySaveFailed'
  | 'promptLibraryDeleteFailed'
  | 'promptLibraryEditorTitle'
  | 'promptLibraryNewTitle'
  | 'promptLibraryContentLabel'
  | 'promptLibraryContentPlaceholder'
  | 'promptLibraryCategoryLabel'
  | 'promptLibraryUntitled'
  | 'promptLibraryCount'
  | 'promptCategoryGeneral'
  | 'promptCategoryCharacter'
  | 'promptCategoryScene'
  | 'promptCategoryShot'
  | 'promptCategoryCamera'
  | 'promptCategoryDialogue'
  | 'promptCategorySound'
  | 'promptCategoryStyle'
  | 'promptCategoryOther'
  | 'shotRefAdd'
  | 'shotRefImagesHint'
  | 'shotRefImagesNone'
  | 'shotRefImagesTitle'
  | 'shotRefSkipped'
  | 'shotPromptSubjectsHint'
  | 'shotPromptSubjectsTitle'
  | 'shotMultiRoleRoles'
  | 'shotMultiRoleHint'
  | 'segmentRefsLabel'
  | 'episodeSyncWorkflow'
  | 'episodeSyncWorkflowHint'
  | 'episodeSyncWorkflowDone'
  | 'episodeSyncWorkflowFailed'
  | 'episodeExport'
  | 'episodeExportDone'
  | 'episodeExportFailed'
  | 'screenplayExport'
  | 'screenplayExportHint'
  | 'screenplayExportDone'
  | 'episodeImport'
  | 'episodeImportHint'
  | 'episodeImportDone'
  | 'episodeImportFailed'
  | 'segmentRefsEmpty'
  | 'segmentAddRef'
  | 'segmentRefSearch'
  | 'segmentRefPickerEmpty'
  | 'segmentRefImages'
  | 'segmentRefVideos'
  | 'segmentRefResource'
  | 'segmentRefRoles'
  | 'segmentRefScenes'
  | 'segmentRefProps'
  | 'segmentRefCostumes'
  | 'segmentRefOthers'
  | 'segmentGenerateAllImages'
  | 'segmentGenerateAllImagesDone'
  | 'segmentGenerateAllVideosDone'
  | 'segmentRemove'
  | 'segmentSaveFailed'
  | 'segmentAddFailed'
  | 'segmentRemoveFailed'
  | 'segmentStoryboardPlan'
  | 'segmentStoryboardNone'
  | 'segmentPlanDisabledHint'
  | 'segmentGenImagesDisabledHint'
  | 'storyboardSave'
  | 'shotName'
  | 'shotGenerateImage'
  | 'shotTakeLabel'
  | 'shotTakeImage'
  | 'shotTakeVideo'
  | 'shotGenerateVideo'
  | 'shotGenerating'
  | 'shotQueuePosition'
  | 'shotQueueCancelHint'
  | 'segmentQueueStatus'
  | 'segmentQueueCancel'
  | 'segmentQueueCancelQueued'
  | 'segmentQueueCancelQueuedHint'
  | 'segmentQueueRetry'
  | 'segmentQueueProviders'
  | 'segmentQueueStalling'
  | 'shotRunsOn'
  | 'shotImageDone'
  | 'shotImageQueued'
  | 'shotVideoQueued'
  | 'shotGenerateFailed'
  | 'refInsertToken'
  | 'brandName'
  | 'brandTagline'
  | 'dockTitle'
  | 'statResources'
  | 'generateParamAuto'
  | 'generateImageModel'
  | 'generateVideoModel'
  | 'generateVideoResolution'
  | 'generateModelCatalogUnavailable'
  | 'modelNotInProviderCatalog'
  | 'generateResultTitle'
  | 'generateResultSource'
  | 'generateResultSourceUnknown'
  | 'generateResultView'
  | 'generateResultAsReference'
  | 'generateResultDismiss'
  | 'assetSearchPlaceholder'
  | 'storageUsageLabel'
  | 'storageUsageFiles'
  | 'storageUsageLoading'
  | 'storageRevealFolder'
  | 'storageRevealFailed'
  | 'assetSortLabel'
  | 'assetSortNewest'
  | 'assetSortOldest'
  | 'assetSortLargest'
  | 'assetSortName'
  | 'assetSearchEmpty'
  | 'previewAsReference'
  | 'previewAsLastFrame'
  | 'previewAsReferenceVideo'
  | 'previewSentReference'
  | 'previewSentLastFrame'
  | 'previewSentReferenceVideo'
  | 'storyboardNeedsShotsForPipeline'
  | 'taskErrorShow'
  | 'taskErrorHide'
  | 'taskErrorHint'
  | 'railAssets'
  | 'railSkills'
  | 'railTasks'
  | 'railHealth'
  | 'railDefaults'
  | 'statusReady'
  | 'monitorProgram'
  | 'transportPlay'
  | 'timelineZoom'
  | 'trackVideoId'
  | 'transcribePick'
  | 'transcribeClean'
  | 'transcribeCleanHint'
  | 'transcribeSplit'
  | 'transcribeSplitHint'
  | 'transcribeRun'
  | 'transcribing'
  | 'transcribeDone'
  | 'transcribeNoTiming'
  | 'transcribeFailed'
  | 'transcribeHint'
  | 'trackAudioId'
  | 'trackSubtitleId'
  | 'paneError'
  | 'paneErrorRetry'
  | 'canvasUndo'
  | 'canvasRedo'
  | 'canvasCopy'
  | 'canvasPaste'
  | 'canvasImportWorkflow'
  | 'canvasExportWorkflow'
  | 'canvasImportWorkflowDone'
  | 'canvasImportWorkflowFailed'
  | 'canvasPasteEmpty'
  | 'canvasDeleteSelected'
  | 'canvasRunNode'
  | 'canvasSelected'
  | 'nodeErrorDetails'
  | 'clipDuplicate'
  | 'transportPause'
  | 'clipResizeStart'
  | 'timelineClipMissingAsset'
  | 'clipResizeEnd'
  | 'fps'
  | 'clipSpeed'
  | 'clipSpeedCurve'
  | 'speedCurveLinear'
  | 'speedCurveIn'
  | 'speedCurveOut'
  | 'speedCurveInOut'
  | 'speedCurveHint'
  | 'clipFade'
  | 'clipTransition'
  | 'clipTransitionDuration'
  | 'clipCrop'
  | 'clipCropX'
  | 'clipCropY'
  | 'clipCropW'
  | 'clipCropH'
  | 'clipCropRemove'
  | 'kfTitle'
  | 'kfAdd'
  | 'kfAddHint'
  | 'kfEmpty'
  | 'kfTime'
  | 'kfScale'
  | 'kfOpacity'
  | 'kfOffsetX'
  | 'kfOffsetY'
  | 'kfVolume'
  | 'kfEase'
  | 'kfEaseLinear'
  | 'kfEaseIn'
  | 'kfEaseOut'
  | 'kfEaseInOut'
  | 'kfHint'
  | 'colorPreset'
  | 'colorPreset_none'
  | 'colorPreset_warm'
  | 'colorPreset_cool'
  | 'colorPreset_mono'
  | 'colorPreset_vivid'
  | 'colorPreset_film'
  | 'colorBrightness'
  | 'colorContrast'
  | 'colorSaturation'
  | 'colorHue'
  | 'colorLut'
  | 'colorLutHint'
  | 'subtitlePreset'
  | 'subtitleFontFile'
  | 'subtitleFontFileHint'
  | 'subtitlePreset_plain'
  | 'subtitlePreset_outline'
  | 'subtitlePreset_box'
  | 'subtitlePreset_flower'
  | 'subtitlePreset_vertical'
  | 'subtitlePresetApplyAll'
  | 'subtitlePresetApplyAllHint'
  | 'subtitlePresetApplyAllDone'
  | 'subtitlePresetApplyAllDoneSame'
  | 'subtitlePresetApplyAllNoop'
  | 'subtitleSpeakerColors'
  | 'subtitleSpeakerColorsHint'
  | 'subtitleSpeakerColorsDone'
  | 'subtitleSpeakerColorsNoop'
  | 'subtitleSpeakerColorsNone'
  | 'subtitleOutline'
  | 'subtitleOutlineColor'
  | 'subtitleBackground'
  | 'subtitleBackgroundOpacity'
  | 'trackFade'
  | 'audioTools'
  | 'trackCutPoints'
  | 'cutPointAdd'
  | 'cutPointClear'
  | 'cutPointExists'
  | 'cutPointFull'
  | 'cutPointOutOfRange'
  | 'cutPointCleared'
  | 'trackBeatGrid'
  | 'beatGridNone'
  | 'beatDetect'
  | 'beatDetecting'
  | 'beatDetectDone'
  | 'beatDetectFailed'
  | 'beatDetectNoClip'
  | 'beatGridClear'
  | 'beatGridCleared'
  | 'beatGridHint'
  | 'preflightRun'
  | 'preflightRunning'
  | 'preflightHint'
  | 'preflightFailed'
  | 'preflightQcNone'
  | 'preflightJump'
  | 'colorApplyEpisode'
  | 'colorApplyEpisodeHint'
  | 'colorClearEpisode'
  | 'colorClearEpisodeHint'
  | 'colorApplyConfirm'
  | 'colorClearConfirm'
  | 'colorApplyConfirmGo'
  | 'colorApplyDone'
  | 'colorClearDone'
  | 'colorApplyNone'
  | 'colorClearNone'
  | 'colorSkipped'
  | 'colorUndoHint'
  | 'voiceEnhance'
  | 'voiceEnhanceHint'
  | 'voiceEnhanceOff'
  | 'voiceEnhanceClean'
  | 'voiceEnhanceStrong'
  | 'normalizeLoudness'
  | 'transitionFade'
  | 'transitionWipeleft'
  | 'transitionCircleopen'
  | 'subtitlesBatch'
  | 'subtitlesBatchPlaceholder'
  | 'subtitlesApply'
  | 'templateMarket'
  | 'templateMarketEmpty'
  | 'templateDramaSeries'
  | 'paneDiagnostics'
  | 'diagOutputs'
  | 'diagRenders'
  | 'diagRenderP50'
  | 'diagRenderP90'
  | 'diagRenderFinished'
  | 'diagRenderFailed'
  | 'diagErrors'
  | 'diagErrorsNone'
  | 'diagRefresh'
  | 'integrityCheck'
  | 'integrityRun'
  | 'integrityRunning'
  | 'integrityHealthy'
  | 'integritySummary'
  | 'integrityHint'
  // ---- F2 多参考图选择器 ----
  | 'generateRefsPreviewHint'
  // ---- 生成方式标签页（生图 / 生视频）与参考图选择 ----
  | 'createTabImage'
  | 'createTabVideo'
  | 'refPickerSearch'
  | 'refPickerAssets'
  | 'refPickerResources'
  | 'refPickerEmpty'
  | 'refPickerAdded'
  | 'videoFirstFrame'
  | 'videoFirstFramePick'
  | 'modelDetails'
  | 'defaultsFollow'
  | 'defaultSeriesName'
  | 'generateRefsFull'
  // ---- F3 生成进度 ----
  | 'generateElapsed'
  | 'generateProgress'
  // ---- G4 首尾帧 / 视频编辑 ----
  | 'videoLastFrame'
  | 'videoReferenceVideo'
  | 'videoRealPerson'
  | 'videoEditPending'
  // ---- G2 物料库分栏 ----
  | 'resourceLibraries'
  | 'resourceTabOther'
  | 'resourceDetails'
  | 'resourceHideDetails'
  | 'resourceCreateHint'
  | 'resourceFilterPlaceholder'
  // ---- B17 片段分割 ----
  | 'clipSplit'
  | 'clipSplitOutsideHint'
  | 'clipInspectorEmpty'
  | 'clipInspectorFallback'
  // ---- B-6 模板市场（F4 快速模板分组 + 描述） ----
  | 'templateQuickGroup'
  | 'templateFullGroup'
  | 'templateQuickImageHint'
  | 'templateQuickVideoHint'
  | 'templateStoryboardHint'
  | 'templateCoverHint'
  // ---- B-7 素材批量操作 ----
  | 'assetSelect'
  | 'assetSelectedCount'
  | 'bulkRemove'
  | 'bulkReference'
  | 'bulkClear'
  | 'bulkRemoveDone'
  | 'bulkRemoveSkipped'
  | 'bulkForceRemove'
  | 'bulkReferenceDone'
  | 'bulkReferenceNone'
  // ---- B-8 资源多参考图 ----
  | 'resourceRefsManage'
  | 'resourceRefsEditorTitle'
  | 'resourceRefsAdd'
  | 'resourceRefsRemove'
  | 'resourceRefsClear'
  | 'resourceRefsFull'
  | 'resourceRefsCount'
  | 'resourceRefsDuplicate'
  | 'resourceAttachSelected'
  | 'resourceFilterEmpty'
  | 'resourceUseSelectedHint'
  | 'resourceEdit'
  | 'resourceEditSave'
  | 'resourceNoteHint'
  | 'resourceRefPreview'
  | 'resourceFirstRefHint'
  | 'resourceRefsNone'
  // ---- 提示词带入（提取提示词页与分镜镜头共用） ----
  | 'promptApplyDone'
  | 'healthSize'
  | 'healthDupes'
  | 'healthStats'
  | 'healthRun'
  | 'healthRunning'
  | 'healthEmptyHint'
  | 'healthSizeSummary'
  | 'healthMedian'
  | 'healthUnused'
  | 'healthNoDupes'
  | 'healthReclaimable'
  | 'healthSuggestedKeep'
  | 'healthNoProjects'
  | 'healthAssets'
  | 'healthReferenced'
  | 'healthTimelines'
  | 'regenerate'
  | 'regenerateHint'
  | 'regenerateNoPrompt'
  | 'useAsReference'
  | 'useAsRefHint'
  | 'addToTimeline'
  | 'addToTimelineHint'
  | 'addToTimelineDone'
  | 'noTimelinesHint'
  | 'segPreviewTitle'
  | 'segPreviewEmpty'
  | 'segPlay'
  | 'segPause'
  | 'segReplay'
  | 'segTotal'
  | 'segJump'
  | 'pipelineScriptLabel'
  | 'seriesScriptLabel'
  | 'pipelineScriptPlaceholder'
  | 'pipelineShots'
  | 'pipelineDuration'
  | 'pipelinePlanEpisodes'
  | 'pipelinePlanSegments'
  | 'pipelinePlanShots'
  | 'pipelineTargetSec'
  | 'pipelineTargetSecHint'
  | 'pipelineAuto'
  | 'pipelineAutoCountsHint'
  | 'pipelineSummaryCount'
  | 'pipelineGenerate'
  | 'pipelineBatchProgress'
  | 'pipelineBatchFailure'
  | 'pipelineBatchReview'
  | 'pipelineRetrySucceeded'
  | 'pipelineRetryFailed'
  | 'pipelineAutoSplit'
  | 'pipelineGeneratingScript'
  | 'pipelineGenerateNeedsSource'
  | 'pipelineNeedsProject'
  | 'pipelinePlanOpen'
  | 'pipelinePlanHint'
  | 'pipelinePlanRequest'
  | 'pipelinePlanRequestPlaceholder'
  | 'pipelinePlanCompose'
  | 'pipelinePlanComposing'
  | 'pipelinePlanRecognized'
  | 'pipelinePlanMode'
  | 'pipelinePlanRatio'
  | 'pipelinePlanShotsCount'
  | 'pipelinePlanDuration'
  | 'pipelinePlanBudget'
  | 'pipelinePlanWarnings'
  | 'pipelinePlanConfirm'
  | 'pipelinePlanRunning'
  | 'pipelinePlanDone'
  | 'pipelinePlanRuns'
  | 'pipelinePlanRetry'
  | 'pipelinePlanResumeExact'
  | 'pipelinePlanDeliver'
  | 'pipelinePlanDelivering'
  | 'pipelinePlanDeliverDone'
  | 'pipelinePlanDeliverNoOutput'
  | 'pipelinePlanDeliverMissing'
  | 'pipelinePlanDelivered'
  | 'pipelinePlanNoScript'
  | 'voiceTitle'
  | 'voicePlan'
  | 'voiceLines'
  | 'voiceChars'
  | 'voiceEstimate'
  | 'voiceNotReady'
  | 'voiceVoice'
  | 'voiceDefaultVoice'
  | 'voiceDurationHint'
  | 'dubLinesTitle'
  | 'dubLinesHint'
  | 'dubLinesEmpty'
  | 'dubSilentShots'
  | 'dubLineNoDialogue'
  | 'dubSpeakerVoice'
  | 'dubLinePending'
  | 'dubLineRunning'
  | 'dubLineDone'
  | 'dubLineFailed'
  | 'dubLineRetry'
  | 'dubLineWarningLong'
  | 'dubLineWarningShort'
  | 'dubAllSource'
  | 'dubAllRunning'
  | 'dubAllDone'
  | 'dubFailedCount'
  | 'dubRetryFailed'
  | 'dubToTimeline'
  | 'dubToTimelineDone'
  | 'dubToTimelineSkipped'
  | 'dubOverflow'
  | 'dubNeedsTimeline'
  | 'dubNeedsShots'
  | 'dubPartialFailed'
  | 'dubAutoplayHint'
  | 'voiceCloneTag'
  | 'voiceCloneTitle'
  | 'voiceCloneSampleLabel'
  | 'voiceCloneSamplePlaceholder'
  | 'voiceCloneNameLabel'
  | 'voiceCloneNamePlaceholder'
  | 'voiceCloneRun'
  | 'voiceCloning'
  | 'voiceCloneDone'
  | 'voiceClonePickFile'
  | 'voiceCloneFilePicked'
  | 'storyboardScriptPlaceholder'
  | 'storyboardPlanning'
  | 'storyboardNeedsScript'
  | 'storyboardNeedsProject'
  | 'storyboardPlanFailed'
  | 'storyboardPlanDone'
  | 'storyboardAddShot'
  | 'storyboardRemoveShot'
  | 'storyboardImagePromptLabel'
  | 'storyboardEmptyPrompt'
  | 'paneExports'
  | 'panePublish'
  | 'deskHeroReady'
  | 'deskHeroBlocked'
  | 'deskHeroAttention'
  | 'deskGroupPlatform'
  | 'deskGroupCopy'
  | 'deskGroupCover'
  | 'deskGroupOutputs'
  | 'deskGroupTargets'
  | 'deskGroupDeliverables'
  | 'deskGotoVideoTrack'
  | 'deskGotoPublishConfig'
  | 'deskFieldToRender'
  | 'deskConfig'
  | 'deskChecks'
  | 'deskExecute'
  | 'deskRecords'
  | 'deskCoverAt'
  | 'deskUsePlayhead'
  | 'deskCoverCandidates'
  | 'deskCoverApproximate'
  | 'deskCoverUnavailable'
  | 'deskCoverCrop'
  | 'deskExits'
  | 'deskExitLocal'
  | 'deskExitPackage'
  | 'deskExitCloud'
  | 'deskExitReview'
  | 'deskPlannedAt'
  | 'deskTimingHint'
  | 'deskReadiness'
  | 'deskReadinessNote'
  | 'deskCopy'
  | 'deskCopyDone'
  | 'deskCopyFailed'
  | 'deskOpenStudio'
  | 'deskOpenStudioFailed'
  | 'deskRun'
  | 'deskRunFailed'
  | 'deskRunDone'
  | 'deskRunPartial'
  | 'deskRenderFailed'
  | 'deskRecordSaveFailed'
  | 'deskPackageMissing'
  | 'deskPackageFailed'
  | 'deskOpenFolder'
  | 'deskRemoveRecord'
  | 'deskCheckBlocked'
  | 'deskCheckLimit'
  | 'deskCheckSuggestion'
  | 'deskCheckReviewGate'
  | 'deskChecksOk'
  | 'deskStale'
  | 'deskEmptyRecords'
  | 'deskRefresh'
  | 'deskCopySuggestion'
  | 'deskSteps'
  | 'deskStepPending'
  | 'deskStepRunning'
  | 'deskStepBlocked'
  | 'deskStepSucceeded'
  | 'deskStepFailed'
  | 'deskStepSkipped'
  | 'deskFieldFilled'
  | 'deskFieldMissing'
  | 'deskRunRemote'
  | 'deskRunStarting'
  | 'deskRunProgressLabel'
  | 'deskRunDoneRemote'
  | 'deskReuseExisting'
  | 'deskReuseCloud'
  | 'deskReuseReview'
  | 'deskDedupeHit'
  | 'deskDismiss'
  | 'deskCancel'
  | 'deskCancelDone'
  | 'deskCancelUploadNote'
  | 'deskRerun'
  | 'deskRerunOverwrite'
  | 'deskStepElapsed'
  | 'deskStepRunningElapsed'
  | 'deskStepNameRender'
  | 'deskStepNamePackage'
  | 'deskStepNameReview'
  | 'deskStepNameCloud'
  | 'deskStepNameSlices'
  | 'deskFailureRender'
  | 'deskFailureFile'
  | 'deskFailureNetwork'
  | 'deskFailureAuth'
  | 'deskFailureCloudConflict'
  | 'deskFailureReview'
  | 'deskFailureUnknown'
  | 'deskRecordSteps'
  | 'deskOpenCloud'
  | 'deskCopyCloud'
  | 'deskOpenReview'
  | 'deskCopyReview'
  | 'deskPlannedDue'
  | 'deskComplianceIgnore'
  | 'deskComplianceNote'
  | 'deskComplianceLexicon'
  | 'deskComplianceLexiconEdit'
  | 'deskApproval'
  | 'deskApprovalNote'
  | 'deskApprovalSummary'
  | 'deskApprovalAnonymous'
  | 'deskApprovalReviewerPlaceholder'
  | 'deskApprovalNotePlaceholder'
  | 'deskApprovalSave'
  | 'deskApprovalNeedRecord'
  | 'deskApprovalSaved'
  | 'deskExportCsv'
  | 'deskExportJson'
  | 'deskPostCard'
  | 'deskPostUrlPlaceholder'
  | 'deskPostAliasPlaceholder'
  | 'deskMetricViews'
  | 'deskMetricLikes'
  | 'deskMetricComments'
  | 'deskPostNotePlaceholder'
  | 'deskPostSave'
  | 'deskPostSaved'
  | 'deskOpenPost'
  | 'deskAssistNoService'
  | 'deskAssistNoProvider'
  | 'deskAssistReady'
  | 'deskAssistRecheck'
  | 'deskAssistGuide'
  | 'deskAssistCopyGuide'
  | 'deskAssistUsage'
  | 'deskAssistModePrefill'
  | 'deskAssistModeAuto'
  | 'deskAssistAutoBlocked'
  | 'deskAssistConfirmLabel'
  | 'deskOneClick'
  | 'deskOneClickRunning'
  | 'deskOneClickDone'
  | 'deskOneClickAwait'
  | 'deskOneClickFail'
  | 'deskOneClickNeedAuth'
  | 'deskOneClickNeedPackage'
  | 'deskOneClickCdpOff'
  | 'deskOneClickPostUrl'
  | 'deskOneClickStop'
  | 'deskOneClickStopping'
  | 'deskOneClickStopped'
  | 'deskOneClickProgressLabel'
  | 'deskOneClickStage'
  | 'deskOneClickPhasePrepare'
  | 'deskOneClickPhaseAttach'
  | 'deskOneClickPhasePage'
  | 'deskOneClickPhaseOpenUpload'
  | 'deskOneClickPhaseUpload'
  | 'deskOneClickPhaseUploadVerify'
  | 'deskOneClickPhaseTitle'
  | 'deskOneClickPhaseDescription'
  | 'deskOneClickPhaseTags'
  | 'deskOneClickPhaseDeclaration'
  | 'deskOneClickPhasePublish'
  | 'deskOneClickPhaseVerify'
  | 'deskOneClickPhaseCancel'
  | 'deskOneClickLoginTip'
  | 'deskClose'
  | 'deskTabHint'
  | 'deskBatchTargets'
  | 'deskBatchEditTarget'
  | 'deskBatchRemoveTarget'
  | 'deskBatchAddTarget'
  | 'deskBatchUseMaster'
  | 'deskBatchOverrideTitle'
  | 'deskBatchOverrideDescription'
  | 'deskBatchOverrideTags'
  | 'deskBatchResetMaster'
  | 'deskBatchRun'
  | 'deskBatchCancel'
  | 'deskBatchStatusPending'
  | 'deskBatchStatusRunning'
  | 'deskBatchStatusSucceeded'
  | 'deskBatchStatusFailed'
  | 'deskBatchStatusSkipped'
  | 'deskBatchNoTargets'
  | 'deskBatchBlocked'
  | 'deskBatchAllSkipped'
  | 'deskBatchDone'
  | 'deskBatchCancelled'
  | 'deskAutoRetryLabel'
  | 'deskAutoRetryNotice'
  | 'deskWorksRun'
  | 'deskWorksEmpty'
  | 'deskWorksNoPlatform'
  | 'deskWorksNone'
  | 'deskWorksDone'
  | 'deskWorksFailed'
  | 'exportsHint'
  | 'exportsEmpty'
  | 'exportsFilterAll'
  | 'exportsNeedTimeline'
  | 'exportsFilterProject'
  | 'exportsRefresh'
  | 'exportsOutput'
  | 'exportsElapsed'
  | 'exportsError'
  | 'exportsRetry'
  | 'exportsRetryDone'
  | 'exportsRetryFailed'
  | 'exportsPlay'
  | 'exportsReveal'
  | 'exportsRevealFailed'
  | 'exportsCount'
  | 'exportsFailedNote'
  | 'exportsCancelledNote'
  | 'railExports'
  | 'railHelp'
  | 'helpTitle'
  | 'helpModes'
  | 'helpModeQuick'
  | 'helpModeWorkflow'
  | 'helpModeTimeline'
  | 'helpModeScript'
  | 'helpContactTitle'
  | 'helpContactOrg'
  | 'helpContactWechat'
  | 'helpVersionTitle'
  | 'helpVersionUnknown'
  | 'helpUpdateCheck'
  | 'helpUpdateChecking'
  | 'helpUpdateAvailable'
  | 'helpUpdateNow'
  | 'helpUpdateHint'
  | 'helpUpdateLatest'
  | 'helpUpdateFailed'
  | 'helpUpdateManual'
  | 'updateChip'
  | 'helpClose'
  | 'exampleProject'
  | 'exampleProjectDone'
  // ---- B-20 分镜合并：文本模型拆解 / 文件导入 / 局部重拆 / 导出落库 ----
  | 'pipelineTextModel'
  | 'pipelineTextModelHint'
  | 'pipelineTextModelMissing'
  | 'pipelineImportScript'
  | 'pipelineScriptChars'
  | 'pipelineImportScriptHint'
  | 'pipelineImporting'
  | 'pipelineImportedLabel'
  | 'pipelineImportRemove'
  | 'pipelineImportFailedShort'
  | 'pipelineImportDone'
  | 'pipelineImportFailed'
  | 'pipelineSkill'
  | 'pipelineSkillHint'
  | 'pipelineSkillMissing'
  // ---- B-3 融合生图参数化（姿态 / 镜头 / 风格 / 场景裁剪） ----
  | 'fusionPoseLabel'
  | 'fusionPoseNone'
  | 'poseStanding'
  | 'poseSitting'
  | 'poseWalking'
  | 'poseRunning'
  | 'poseFighting'
  | 'poseCasting'
  | 'poseLookingUp'
  | 'poseBackView'
  | 'fusionLensLabel'
  | 'fusionLensNone'
  | 'lensWide'
  | 'lensMedium'
  | 'lensCloseup'
  | 'lensExtremeCloseup'
  | 'lensHighAngle'
  | 'lensLowAngle'
  | 'lensOverhead'
  | 'fusionStyleNotePlaceholder'
  | 'fusionCropLabel'
  | 'fusionCropX'
  | 'fusionCropY'
  | 'fusionCropWidth'
  | 'fusionCropHeight'
  | 'fusionCropHint'
  | 'fusionCropInvalid'
  // ---- B-4 视频续写显式模式 ----
  | 'videoContinuation'
  | 'videoContinuationHint'
  | 'videoContinuationNeedsRefVideo'
  // ---- B-5 成片多比例切片 ----
  | 'ratioSlicesTitle'
  | 'ratioSlicesHint'
  | 'ratioSlicesRun'
  | 'ratioSlicesBusy'
  | 'ratioSlicesNone'
  | 'ratioSlicesDone'
  | 'ratioSlicesFailed'
  | 'ratioSlicesNeedsTimeline'
  | 'ratioPortrait9x16'
  | 'ratioSquare1x1'
  | 'ratioClassic4x3'
  // ---- B-6 模型能力卡 + 提示词风控 ----
  | 'modelCardsTitle'
  | 'modelCardsHint'
  | 'modelCardsEmpty'
  | 'modelCardsLoadFailed'
  | 'modelCardsDrift'
  | 'modelCardsProviderModels'
  | 'modelCardKindsImage'
  | 'modelCardKindsVideo'
  | 'modelCardKindsText'
  | 'modelCardKindsAudio'
  | 'modelCardKindsOther'
  | 'modelCardDuration'
  | 'modelCardDurationCustom'
  | 'modelCardDurationFixed'
  | 'modelCardRatios'
  | 'modelCardPrice'
  | 'modelCardPriceOutput'
  | 'modelCardPriceInput'
  | 'modelCardCoefficient'
  | 'modelCardOfficialPricing'
  | 'modelCardOfficialPricingLink'
  | 'modelCardPriceNoVideo'
  | 'modelCardPriceWithVideo'
  | 'modelCardPricingItem'
  | 'modelCardPricingPrice'
  | 'modelCardPricingUnit'
  | 'modelCardVerified'
  | 'modelLiveAvailable'
  | 'modelLiveMissing'
  | 'modelLiveUnknown'
  | 'modelLiveProbeOk'
  | 'modelLiveProbeFailed'
  | 'defaultsOptionsMissing'
  | 'defaultsOptionsLoading'
  | 'modelCardUnverified'
  | 'modelCardUnregistered'
  | 'modelCardUnregisteredHint'
  | 'modelFeatureOn'
  | 'modelFeatureOff'
  | 'modelCardTextToVideo'
  | 'modelCardImageToVideo'
  | 'modelCardFirstLastFrame'
  | 'modelCardMultiFrame'
  | 'modelCardMultiReferenceVideo'
  | 'modelCardReferenceVideo'
  | 'modelCardAudio'
  | 'modelCardTextToImage'
  | 'modelCardImageToImage'
  | 'modelCardMultiReference'
  | 'modelCardTips'
  // ---- B-7 资源分类 + 重绘计划 ----
  | 'resourceFoldersTitle'
  | 'resourceFolderAll'
  | 'resourceFolderUncategorized'
  | 'resourceFolderNone'
  // ---- B-18 物料手动挑选 + 匹配回显 ----
  | 'pipelineManualPick'
  // ---- 剧本生成：四个分区共享输入 + 角色提取 / 角色卡片 ----
  | 'scriptSharedInputTitle'
  | 'scriptSharedInputDesc'
  | 'extractModelLabel'
  | 'extractPromptLabel'
  | 'extractPromptPlaceholder'
  | 'roleCardsTitle'
  | 'roleCardsEmpty'
  | 'roleCardDefault'
  | 'roleCardSetupTitle'
  | 'roleFieldIdentity'
  | 'roleFieldGoal'
  | 'roleFieldSecret'
  | 'roleFieldRelation'
  | 'roleFieldTwist'
  | 'roleCardSetupSaved'
  | 'roleCardApplyDefault'
  | 'roleCardGenerating'
  | 'roleCardPreview'
  | 'roleCardGenerated'
  | 'roleCardNeedsProject'
  | 'rolePrimaryView'
  | 'autoLinkSuggestions'
  | 'autoLinkNoReference'
  | 'autoLinkAmbiguous'
  | 'autoLinkInsert'
  | 'autoLinkViaName'
  | 'autoLinkViaAlias'
  | 'autoLinkViaFolder'
  | 'planEpisodeUnit'
  | 'planSegmentUnit'
  | 'timelineClipDeleted'
  | 'timelineUndo'
  | 'timelineCutSubtitle'
  | 'timelineCutHint'
  | 'timelineCutDone'
  | 'timelineCutNothing'
  | 'timelineRangeCut'
  | 'tlAuxTools'
  | 'segPreviewRole'
  | 'clipInspectorAdvanced'
  | 'segmentAdvanced'
  | 'segmentShotUnit'
  | 'scriptSettings'
  | 'episodeMore'
  | 'episodeSyncConfirmTitle'
  | 'episodeSyncConfirmBody'
  | 'episodeSyncUndo'
  | 'episodeSyncDone'
  // ---- 首次启动演示数据 ----
  | 'demoBanner'
  | 'demoBannerMissing'
  | 'demoClear'
  | 'demoReload'
  | 'demoLoaded'
  | 'demoCleared'
  | 'demoFailed'
  | 'demoBannerDismiss'
  | 'demoBannerRestore'
  | 'helpDemoTitle'
  | 'pipelineGenerateCancel'
  | 'pipelineGenerateCancelled'
  | 'shotViewCard'
  | 'shotViewTable'
  | 'shotFieldShotSize'
  | 'shotFieldAngle'
  | 'shotFieldLighting'
  | 'shotFieldDialogue'
  | 'shotFieldSpeaker'
  | 'shotFieldSound'
  | 'shotFieldCamera'
  | 'shotFieldBlocking'
  | 'shotFieldTrajectory'
  | 'shotBlockingPresets'
  | 'shotAnglePresets'
  | 'shotLensPresets'
  | 'shotApplyFields'
  | 'shotApplyFieldsHint'
  | 'shotFieldFinalPrompt'
  | 'shotComposePrompt'
  | 'shotComposeDone'
  | 'shotFramesLabel'
  | 'shotFramesTextModel'
  | 'shotGenerateFrames'
  | 'shotFramesHint'
  | 'shotFramesEmpty'
  | 'shotFramesGenerated'
  | 'shotFramesFailed'
  | 'shotCopyPrompt'
  | 'shotCopyDone'
  | 'shotCopyFailed'
  | 'shotTableActions'
  // ---- 2026-12-30 全局面板文案一致性复查（去内部术语 / 补本地化 / 计数带单位） ----
  | 'diagOutputFiles'
  | 'diagOutputReferenced'
  | 'diagRendersState'
  | 'ffmpegUnavailable'
  | 'healthScannedFiles'
  | 'healthTopShare'
  | 'canvasIssueCount'
  | 'canvasPlannedCount'
  | 'canvasIssuesMore'
  | 'canvasIssuesCollapse'
  | 'canvasImportMapped'
  | 'skillVisibilityOfficial'
  | 'skillVisibilityTeam'
  | 'skillVisibilityPrivate'
  | 'skillCloudWorkflowSummary'
  | 'assetKindImage'
  | 'assetKindVideo'
  | 'assetKindAudio'
  | 'modelCardPerSec'
  | 'removeImpactUnits'
  | 'reviewShareMeta'
  | 'reviewNotesRejectedMore'
  // ---- 2026-12-29 遗留口径收口：去「宿主」措辞 / 领域提示双语 ----
  | 'workbenchLocaleCode'

/** Dictionary namespace owned by this plugin's browser half. */
export { NS } from './locale-ns.ts'

/** English copy. */
export const en: Record<WorkbenchLocaleKey, string> = {
  tabTitle: 'Three Video workbench',
  guideDescription: 'Series, media assets and generation tasks for image and video work.',
  sectionProject: 'Series',
  pipelineScriptLabel: 'Episode idea',
  seriesScriptLabel: 'Series script',
  pipelineScriptPlaceholder: 'Rainy street at night — paste a full script, or just a one-line idea and let the model expand it.',
  pipelineShots: 'Shots',
  pipelineDuration: 'Seconds per shot',
  pipelinePlanEpisodes: 'Episodes',
  pipelinePlanSegments: 'Segments / episode',
  pipelinePlanShots: 'Shots / segment',
  pipelineTargetSec: 'Episode target (sec)',
  pipelineTargetSecHint: 'Estimated seconds per episode, not shot or measured: shot count is derived from target ÷ sec per shot, and all shot durations should add up to it (±10%). Leave empty to let the model decide.',
  pipelineAuto: 'Auto',
  pipelineAutoCountsHint: 'Auto counts are estimated from script length (or recommended by the text model when selected) — still editable afterwards',
  pipelineSummaryCount: '({value})',
  pipelineGenerate: 'Generate script',
  pipelineBatchProgress: 'Episode {done}/{total} (failed {failed})',
  pipelineBatchFailure: 'Episode {no} failed: {error}',
  pipelineBatchReview: 'Review: {failed} episodes need attention',
  pipelineRetrySucceeded: 'Episode {no} regenerated successfully',
  pipelineRetryFailed: 'Episode {no} regeneration failed: {error}',
  pipelineAutoSplit: 'Auto-split into {count} episodes and generating them one by one; to set episodes yourself, write "Episode 1 / Episode 2" on separate lines',
  pipelineGeneratingScript: 'Generating…',
  pipelineGenerateNeedsSource: 'Write a script or a one-line idea above first',
  pipelineNeedsProject: 'Create or pick a series first',
  pipelinePlanOpen: 'One-line film plan',
  pipelinePlanHint: 'Describe what you want. Planning costs nothing; generation starts only after you confirm.',
  pipelinePlanRequest: 'Your request',
  pipelinePlanRequestPlaceholder: 'e.g. turn this script into a 30-second vertical film',
  pipelinePlanCompose: 'Build plan (no charge)',
  pipelinePlanComposing: 'Planning…',
  pipelinePlanRecognized: 'Understood',
  pipelinePlanMode: 'Mode',
  pipelinePlanRatio: 'Ratio',
  pipelinePlanShotsCount: 'Shots',
  pipelinePlanDuration: 'Sec / shot',
  pipelinePlanBudget: 'Estimated calls: {n} total ({i} images, {v} videos)',
  pipelinePlanWarnings: 'Notes',
  pipelinePlanConfirm: 'Confirm & run',
  pipelinePlanRunning: 'Running…',
  pipelinePlanDone: 'Started. Check the run list below.',
  pipelinePlanRuns: 'Runs',
  pipelinePlanRetry: 'Retry failed',
  pipelinePlanResumeExact: 'Rerun failed only',
  pipelinePlanDeliver: 'Lay out timeline & export',
  pipelinePlanDelivering: 'Laying out & exporting…',
  pipelinePlanDeliverDone: 'Timeline saved, export started',
  pipelinePlanDeliverNoOutput: 'No successful video output yet — let a run finish first',
  pipelinePlanDeliverMissing: '{n} shot(s) had no output and were skipped',
  pipelinePlanDelivered: 'Timeline {id} · {n} clip(s)',
  pipelinePlanNoScript: 'Write a script first',
  voiceTitle: 'Dub (voice-over)',
  voicePlan: 'Build dub plan',
  voiceLines: 'lines',
  voiceChars: 'chars',
  voiceEstimate: 'estimated',
  voiceNotReady: 'Not available yet',
  voiceVoice: 'Voice',
  voiceDefaultVoice: 'Default voice',
  voiceDurationHint: 'Duration',
  dubLinesTitle: 'Line-by-line dub',
  dubLinesHint: 'One line per shot. Each line synthesizes on its own — a failed line is marked in place and does not stop the rest.',
  dubLinesEmpty: 'No shot has dialogue yet: fill “Dialogue” on the storyboard, then come back.',
  dubSilentShots: 'No dialogue (skipped): {n} shot(s)',
  dubLineNoDialogue: 'No dialogue',
  dubSpeakerVoice: 'Voice for {name}',
  dubLinePending: 'Ready',
  dubLineRunning: 'Synthesizing…',
  dubLineDone: 'Done',
  dubLineFailed: 'Failed',
  dubLineRetry: 'Retry',
  dubLineWarningLong: 'Estimated longer than the shot: the dub will run past this shot',
  dubLineWarningShort: 'Estimated much shorter than the shot: there will be silence',
  dubAllSource: 'Synthesize all',
  dubAllRunning: 'Synthesizing {done}/{total}…',
  dubAllDone: 'Synthesized {done}/{total}',
  dubFailedCount: '{n} line(s) failed — click Retry on the line to try again',
  dubRetryFailed: 'Retry failed lines',
  dubToTimeline: 'Send dub to audio track',
  dubToTimelineDone: 'Added {n} audio clip(s) to the audio track',
  dubToTimelineSkipped: '{n} clip(s) already on the track were skipped',
  dubOverflow: 'Audio runs {s}s past the last picture: the tail will be black in the final cut',
  dubNeedsTimeline: 'Create the timeline first (the dub goes onto its audio track)',
  dubNeedsShots: 'No shots in this episode yet',
  dubPartialFailed: 'Synthesized {done}/{total} lines; the rest failed. Finished lines are kept.',
  dubAutoplayHint: 'Click a finished line to play it',
  voiceCloneTag: 'cloned',
  voiceCloneTitle: 'Clone a voice',
  voiceCloneSampleLabel: 'Sample audio',
  voiceCloneSamplePlaceholder: 'Path under outputs, e.g. outputs/sample.wav',
  voiceCloneNameLabel: 'Voice name',
  voiceCloneNamePlaceholder: 'e.g. MyVoice001',
  voiceCloneRun: 'Clone voice',
  voiceCloning: 'Cloning…',
  voiceCloneDone: 'Voice cloned: {id}',
  voiceClonePickFile: 'Choose sample file…',
  voiceCloneFilePicked: 'Picked: {name}',
  projectNone: 'No series yet',
  projectSyncPaneTitle: 'Cloud sync',
  projectSyncDesc: 'Metadata mirror only — synced is not backed up. Your local series stays the source of truth.',
  projectSyncNoProject: 'Pick a series first.',
  projectSyncSignedOut: 'Not signed in to the threevideo site — local editing keeps working, sync is disabled.',
  projectSyncRefresh: 'Refresh',
  projectSyncUnlinked: 'Not linked yet — the first submit creates the cloud project.',
  projectSyncRemoteAhead: 'Cloud has v{revision}',
  projectSyncBase: 'Local baseline v{revision}',
  projectSyncNoBase: 'No local baseline yet',
  projectSyncPush: 'Submit to cloud',
  projectSyncPushHint: 'Not signed in or no local snapshot yet — submit is disabled until a series is ready.',
  projectSyncPull: 'Pull as copy',
  projectSyncPushed: 'Submitted as v{revision}',
  projectSyncUpToDate: 'Already in sync with v{revision} — nothing to submit',
  projectSyncRevisionSelected: 'Selected v{revision} — "Pull as copy" imports this version',
  projectSyncPulled: 'Pulled into "{name}"',
  projectSyncConflictTitle: 'Cloud changed underneath you',
  projectSyncYours: 'Yours',
  projectSyncTheirs: 'Cloud v{revision}',
  projectSyncDiffToggle: 'Field-level diff (read-only)',
  projectSyncDiffMissing: 'No local baseline — only counts are comparable.',
  projectSyncDiffTruncated: 'Too many differences; showing the first {count}.',
  projectSyncDiffEmpty: 'No visible differences.',
  projectSyncOverride: 'Overwrite cloud',
  projectSyncPullRedo: 'Pull then redo',
  projectSyncSaveAs: 'Save as new series',
  projectSyncMissing: '{count} media file(s) missing locally',
  projectSyncMissingHint: 'Media never syncs. Recover files by importing the author project package.',
  projectSyncPackageDir: 'Project package folder',
  projectSyncInspect: 'Inspect',
  projectSyncImportPackage: 'Import as new series',
  projectSyncPackageDone: 'Imported "{name}" — {missing} file(s) still missing.',
  projectSyncRevisions: 'Recent versions',
  projectSyncRevisionsEmpty: 'Nothing submitted yet.',
  projectSyncError: 'Sync failed',
  projectSyncErrorLine: '{title}: {detail}',
  projectSyncErrNetwork: 'Network connection failed — check your connection and retry.',
  projectSyncErrConflict: 'The cloud has a newer version — choose how to resolve it in the conflict panel.',
  projectSyncErrTooLarge: 'The submission is over the server size limit — split the series or trim media references.',
  projectSyncErrForbidden: 'Your role cannot do that — only the owner or an editor can submit and manage members.',
  projectSyncErrUserNotFound: 'No account matches that email — ask them to sign up first.',
  projectSyncErrProjectNotFound: 'The cloud project is gone or you no longer have access.',
  projectSyncErrMissingField: 'A required field is missing or malformed in the submission.',
  projectSyncErrInvalidField: 'A field in the submission is not valid.',
  projectSyncErrInternal: 'The cloud service hit an internal error — try again shortly.',
  projectSyncClose: 'Close',
  projectSyncColField: 'Field',
  projectSyncColYours: 'Yours',
  projectSyncColTheirs: 'Cloud',
  projectSyncCounts: '{assets} assets · {timelines} timelines · {workflows} workflows',
  projectSyncBusy: 'Working…',
  projectMediaTitle: 'Cloud deliverables',
  projectMediaDesc: 'Only finished videos go up — source media stays local. The web page is read-only.',
  projectMediaNeedLink: 'Submit the cloud project once, then videos can be uploaded.',
  projectMediaEmpty: 'No video in outputs yet — export one first.',
  projectMediaUnplayable: '{count} mkv export(s) can\'t be uploaded — browsers can\'t play matroska. Export mp4 instead.',
  projectMediaUpload: 'Upload',
  projectMediaUploading: 'Uploading…',
  projectMediaUploaded: 'Uploaded "{name}"',
  projectMediaDuplicate: 'Same clip is already in the cloud — upload skipped',
  projectMediaCloud: '{count} video(s) in the cloud',
  projectMediaNone: 'No video in the cloud yet.',
  projectMediaOpen: 'Open on the web',
  projectMediaCopy: 'Copy link',
  projectMediaCopied: 'Link copied',
  projectMediaDelete: 'Delete',
  projectMediaDeleted: 'Deleted {name}',
  projectMediaErrQuota: 'Cloud clip storage for this account is full (account-wide quota): delete an old clip, or export a 720p proxy and retry.',
  projectMediaErrTooLarge: 'This clip is over the single-file limit: export a 720p proxy, or trim it and retry.',
  projectMediaErrBadName: 'The web player cannot play this format — mp4 / mov / webm / m4v only.',
  projectMediaErrNotUploaded: 'The file never reached object storage (the network may have dropped): please retry.',
  projectMediaErrStorageUnavailable: 'Object storage is temporarily unavailable: try again shortly.',
  projectMediaErrorLine: '{title}: {detail}',
  projectMediaErrNotFound: 'The clip is not there (it may have been deleted on the web, or the project was removed).',
  projectMediaErrForbidden: 'Not allowed: only the project owner or an editor can delete a clip.',
  saveSaved: 'Saved',
  saveSaving: 'Saving…',
  saveDirty: 'Unsaved changes',
  saveFailed: 'Save failed',
  modeQuick: 'Quick create',
  modeScript: 'Script',
  scriptTabRoles: 'Characters',
  scriptTabScenes: 'Scenes',
  scriptTabCostumes: 'Costumes',
  scriptTabProps: 'Props',
  scriptTabSplit: 'Storyboard',
  scriptTabExtract: 'Assets',
  scriptTabVoice: 'Voice',
  scriptTabMotion: 'Motion',
  extractKindLabel: 'What to extract',
  extractCostumeTitle: 'Costume extraction',
  extractCostumeDesc: 'Pull costumes and outfits out of the script; each records its style, wearer and pieces for a costume sheet.',
  extractCandidates: 'Candidates',
  voicePanelTitle: 'Voice extraction',
  voicePanelDesc: 'Turn speaking roles into reusable voice profiles: reference audio, preset voice, speed, pitch and emotion.',
  voiceExtractPromptLabel: 'Voice extraction prompt',
  voiceExtractPromptPlaceholder: 'Extra requirements, e.g. only roles with dialogue. Output must stay a JSON array.',
  voiceExtractRun: 'Extract voices',
  voiceCardsTitle: 'Voice profiles',
  voiceCardsDesc: 'One card per speaker: preset or cloned voice, speed, pitch and emotion. Save to the library and audition in place.',
  voiceCardsEmpty: 'Extract voices or add a card manually to configure a speaker.',
  voiceCardAdd: 'Add voice',
  voiceCardUntitled: 'Untitled voice',
  voiceCardName: 'Speaker / voice name',
  voiceCardPrompt: 'Voice description',
  voiceCardPromptPlaceholder: 'Tone, age, timbre, pace and emotional baseline for this speaker.',
  voiceCardVoice: 'Preset voice',
  voiceCardDefaultVoice: 'Default / not set',
  voiceCardSpeed: 'Speed',
  voiceCardPitch: 'Pitch',
  voiceCardEmotion: 'Emotion',
  voiceCardEmotionPlaceholder: 'e.g. calm / excited / narration',
  voiceEmotionCalm: 'calm',
  voiceEmotionExcited: 'excited',
  voiceEmotionSad: 'sad',
  voiceEmotionAngry: 'angry',
  voiceEmotionGentle: 'gentle',
  voiceEmotionTense: 'tense',
  voiceEmotionNarration: 'narration',
  voiceCardRefAudio: 'Reference audio',
  voiceCardRefAudioPlaceholder: 'Optional path under outputs, e.g. outputs/voice-ref.wav',
  voiceCardRefPick: 'Choose file',
  voiceCardPreviewLabel: 'Latest synthesis',
  voiceCardRegister: 'Save to assets',
  voiceCardRegistering: 'Saving…',
  voiceCardRegistered: 'Saved to assets',
  voiceCardRegisterNeedsProject: 'Pick a project first — assets belong to one',
  voiceCardSave: 'Save to library',
  voiceCardSaved: 'Voice saved: {name}',
  voiceCardSynthesize: 'Try synthesis',
  voiceCardSynthesizing: 'Synthesizing…',
  voiceCardSynthesized: 'Synthesis ready',
  motionPanelTitle: 'Motion extraction',
  motionPanelDesc: 'Plan camera moves from the script. Pick a preset or edit keyframes; compile into a readable motion prompt.',
  motionExtractPromptLabel: 'Motion extraction prompt',
  motionExtractPromptPlaceholder: 'Extra requirements, e.g. one track per shot with movement. Output must stay a JSON array.',
  motionExtractRun: 'Extract motion',
  motionCardsTitle: 'Motion tracks',
  motionCardsDesc: 'One card per camera move, saved as a motion-track resource with keyframes.',
  motionCardsEmpty: 'Extract motion or add a track manually, then apply a preset.',
  motionCardAdd: 'Add track',
  motionCardUntitled: 'Untitled track',
  motionCardName: 'Track name',
  motionCardPreset: 'Preset',
  motionCardNote: 'Motion note',
  motionCardNotePlaceholder: 'Camera move, subject position and duration for this track.',
  motionCardSave: 'Save to library',
  motionCardSaved: 'Motion track saved: {name}',
  motionPresetPush: 'Push in',
  motionPresetPull: 'Pull out',
  motionPresetPanLeft: 'Pan left',
  motionPresetPanRight: 'Pan right',
  motionPresetTiltUp: 'Tilt up',
  motionPresetTiltDown: 'Tilt down',
  motionPresetOrbit: 'Orbit',
  motionPresetHold: 'Static',
  motionPresetCustom: 'Custom',
  motionFramesTitle: 'Keyframes',
  motionFrameAdd: 'Add keyframe',
  motionFramesEmpty: 'No keyframes yet — add one or apply a preset.',
  motionFrameTime: 'Time (ms)',
  motionFrameScale: 'Scale',
  motionCompiledPrompt: 'Compiled motion prompt',
  extractRoleTitle: 'Character extraction',
  extractRoleDesc: 'Pull every character out of the current episode script; each candidate can be added to the resource library as a role.',
  extractSceneTitle: 'Scene extraction',
  extractSceneDesc: 'Pull every location out of the script, with time, lighting and set dressing that shot prompts can use.',
  extractPropTitle: 'Props & costume extraction',
  extractPropDesc: 'Pull props and costumes out of the script; costumes record who wears them.',
  extractRun: 'Extract from script',
  extractRunning: 'Extracting…',
  extractSource: 'Source: current episode script',
  extractSourceWithFiles: 'Source: current episode script + imported files',
  extractNeedsScript: 'This episode has no script yet — write one under Storyboard first.',
  extractNeedsModel: 'Pick a text model before extracting.',
  extractNeedsProject: 'Create a series first.',
  extractEmpty: 'No candidates yet — run the extraction, then add the ones you want.',
  extractAdd: 'Add to library',
  extractAdded: 'Added to library: {name}',
  extractExisting: 'In library',
  extractAddLibrary: 'Add to episode prompts',
  extractAddBoth: 'Add to library & episode prompts',
  extractAddedLibrary: 'Added to episode prompts: {name}',
  roleCardGenerateImage: 'Generate image',
  roleCardGeneratePrompt: 'Generate prompt',
  roleCardPromptGenerating: 'Writing prompt…',
  roleCardPromptSaved: 'Prompt generated and saved: {name}',
  roleCardPromptAutoSaved: 'Prompt auto-saved to this episode: {name}',
  roleCardPromptSaveFailed: 'Prompt generated but not saved',
  roleCardPromptAddLibrary: 'Add prompt to episode prompts',
  roleCardPromptAddLibrarySaved: 'Added to episode prompts: {name}',
  roleCardImportLibrary: 'Import from episode prompts',
  roleCardImportLibraryHint: 'Use a saved episode prompt as this card\'s default value.',
  scriptSharedInputTitle: 'Shared script input',
  scriptSharedInputDesc: 'One series script and one import list across all four tabs; saved per project, unchanged when switching episodes.',
  extractModelLabel: 'Extraction text model',
  extractPromptLabel: 'Character extraction prompt',
  extractPromptPlaceholder: 'Extra requirements, e.g. only characters with lines. Output must stay a JSON array.',
  roleCardsTitle: 'Characters',
  roleCardsEmpty: 'Extract characters first, then generate a portrait for each character.',
  roleCardDefault: 'Default value',
  roleCardSetupTitle: 'Character sheet (motivation and information gap)',
  roleFieldIdentity: 'Identity',
  roleFieldGoal: 'Goal',
  roleFieldSecret: 'Secret',
  roleFieldRelation: 'Relations',
  roleFieldTwist: 'Twist identity',
  roleCardSetupSaved: 'Character sheet for "{name}" saved.',
  roleCardApplyDefault: 'Apply default',
  roleCardGenerating: 'Generating…',
  roleCardPreview: 'View character image',
  roleCardGenerated: 'Character "{name}" generated and saved.',
  roleCardNeedsProject: 'Pick a series and an episode before generating a character image.',
  rolePrimaryView: 'Primary reference',
  autoLinkSuggestions: 'Suggested references',
  autoLinkNoReference: 'No reference image',
  autoLinkAmbiguous: 'Same name, please confirm',
  autoLinkInsert: 'Insert reference',
  autoLinkViaName: 'name',
  autoLinkViaAlias: 'alias',
  autoLinkViaFolder: 'tag',
  modulePipeline: 'Script → storyboard',
  modulePipelineDesc: 'Script → episode → segments → shots. Every level can be added to, edited or reordered below.',
  moduleEpisode: 'Episode workspace',
  moduleEpisodeDesc: 'Pick an episode to edit its script, segments, shots, generated images/clips and workflow.',
  scriptStepPlan: 'Script steps',
  scriptStepScript: 'Write script',
  scriptStepSplit: 'Segments',
  scriptStepStoryboard: 'Storyboard',
  scriptStepNow: 'Next',
  scriptStepDone: 'Done',
  scriptStepJump: 'Jump to this step',
  scriptStepHintScript: 'Write or paste the full text, then generate the script.',
  scriptStepHintSplit: 'Split the script into segments — each segment becomes a group of shots.',
  scriptStepHintStoryboard: 'Plan shots segment by segment, then batch-generate images and clips.',
  scriptStepAllDone: 'All three steps are done — sync the storyboard to the canvas, or send clips to the timeline.',
  scriptTextModel: 'Text model',
  scriptTextModelEmpty: 'Not selected',
  scriptDirectorSkill: 'Select segment skill',
  scriptSplit: 'Start splitting',
  scriptSplitting: 'Splitting…',
  scriptSplitHint: 'Split the script into segments with rules or the selected text model',
  episodeScriptJump: 'Jump to segment',
  episodeScriptAll: 'All segments',
  scriptSplitNeedsModel: 'No text model is available, so model-based splitting cannot be used.',
  scriptSplitNeedsScript: 'Write a script before auto-splitting.',
  scriptSplitDone: 'Created {n} segments',
  scriptSplitFailed: 'Auto-split failed',
  scriptSegmentCount: 'Segments',
  scriptSegmentCountHint: 'Leave blank for auto; enter a number to rebuild this episode into exactly that many segments (1–{max})',
  scriptSplitCountInvalid: 'Segment count must be a whole number from 1 to {max}',
  scriptModelsFailed: 'Could not load the text model catalog',
  loginThreeView: 'Sign in to Three Video',
  welcomeUser: 'Welcome, {name}',
  moduleQuick: 'One line, one shot',
  moduleQuickDesc: 'Type one prompt to get a single image or a single clip.',
  moduleCollapse: 'Collapse',
  moduleExpand: 'Expand',
  templateQuickImage: 'Quick image',
  templateQuickVideo: 'Quick video',
  templateStoryboard: 'Storyboard',
  templateCover: 'Cover image',
  templateProductionLine: 'Production line',

  resourceReference: 'Reference (makeup shot)',
  resourceUseSelected: 'Use selected asset',
  resourceFilterEmpty: 'No resource matches the filter — clear it to see all.',
  resourceUseSelectedHint: 'Pick one asset in the “Assets” pane first',
  resourceEdit: 'Edit name and note',
  resourceEditSave: 'Save',
  resourceNoteHint: 'Note is the appearance description used by the redraw plan',
  resourceRefPreview: 'Show this reference image in Preview',
  resourceFirstRefHint: 'The first reference image is the look we keep using',

  resourceClear: 'Clear',

  importFiles: 'Import files…',
  importDone: 'Imported',
  importUnsupported: 'Cannot read file paths here — importing needs the desktop app.',
  importNoProject: 'Select a series before importing files.',
  importSkippedDetail: 'Skipped {count}: {detail}',

  generateReferenceNone: 'Can be empty',
  generateUseSelected: 'Use selected asset',
  generateClearReference: 'Clear reference',
  referenceAsset: 'Reference in prompt',
  refZoom: 'Zoom',

  generateHeading: 'Generate here',
  generatePromptLabel: 'Prompt',
  generatePromptPlaceholder: 'Describe the shot you want…',
  generateBlockRewriting: 'Rewriting the prompt with the skill — this unlocks itself.',
  generateBlockNoEpisode: 'Pick an episode first.',
  generateBlockNoPrompt: 'Write a prompt first.',
  generateImage: 'Generate image',
  generateVideo: 'Generate video',
  generating: 'Generating…',
  generateCancel: 'Cancel',
  generateCancelling: 'Cancelling…',
  generateCancelled: 'Generation cancelled',
  generateCannotCancel: 'This generation can no longer be cancelled — wait for the current request to finish',
  generateDone: 'Result retrieved and filed as an asset',
  generateFailed: 'Generation failed',
  generateRetrievalFailed: 'Could not retrieve the result',
  generateNeedsProject: 'Pick a series at the top first, otherwise the result cannot be filed.',

  modeWorkflow: 'Workflow',
  modeTimeline: 'Timeline',
  paneAssets: 'Assets',
  paneResources: 'Resources',
  paneResourcesNamed: '{series} resources',
  panePreview: 'Preview',
  paneTasks: 'Tasks',
  backgroundJobsSection: 'Background jobs',
  backgroundActive: 'Background ({n})',
  backgroundActiveHint: 'Click to open the task pane',
  paneHealth: 'Library health',
  healthChecking: 'Connecting to app…',
  healthFailed: 'App unavailable',
  panePlanned: 'Not runnable yet — planned for a later phase',
  newProject: 'New series',
  createNeedsName: 'Enter a series name first.',
  projectNamePlaceholder: 'Series name',
  create: 'Create',
  remove: 'Remove',
  confirmRemove: 'Confirm remove',
  refresh: 'Refresh',
  refreshAssetsDone: 'Refreshed · registered {created} · merged {removed}',
  noOutputs: 'No media in the output directory yet',
  noAssets: 'No assets in this series yet',
  previewEmpty: 'Select an asset to preview it',
  previewExpand: 'Enlarge preview',
  previewShrink: 'Restore preview',
  previewPlay: 'Play video in preview',
  refPreview: 'View in preview',
  busy: 'Working…',
  failed: 'Operation failed',
  hostRpcNotReady: 'Plugin not loaded. Quit DSH completely and reopen it (closing the window is not enough).',
  noTasks: 'No tasks recorded yet',
  registerAsAsset: 'Register as asset',
  statusQueued: 'Queued',
  statusRunning: 'Running',
  statusSucceeded: 'Succeeded',
  statusFailed: 'Failed',
  statusCancelled: 'Cancelled',
  cancelTask: 'Cancel task',
  retryTask: 'Retry',
  retryTaskUnavailable: 'This job cannot be retried (its payload was not kept).',
  errBackgroundJobCancelled: 'Background job cancelled',
  errBackgroundJobMissing: 'Background job not found (it may have been cleaned up)',
  errBackgroundJobFailed: 'Background job failed',
  errMediaTaskCancelled: 'Generation cancelled',
  errMediaTaskMissing: 'Generation task no longer exists',
  errMediaTaskFailed: 'Generation failed',
  pipelineJobMissing: 'Task not found',
  pipelineRefreshFailedNotice: 'UI refresh failed (data was saved; switch projects or reopen to see it)',
  pipelineBatchDonePartial: 'Generated {done}; {failed} failed; {unfinished} still running',
  pipelineBatchDoneSummary: 'Batch finished: {done} succeeded, {failed} failed',
  pipelineRefsNotLinked: 'References not auto-linked (pick manually)',
  pipelineRefsLinked: 'References linked for {n} shots',
  pipelineRefsNoNeed: 'References not needed',
  pipelineEnrichFailed: 'Asset enrichment failed: {cause}; references not linked — pick them in the shot',
  cloudExportNeedSync: 'This project is not synced to the cloud yet — submit it from the Cloud Sync panel first',
  cloudExportNotSignedIn: 'Not signed in — the cloud deliverables outlet is unavailable',
  cloudExportListFailed: 'Failed to read cloud projects; the cloud deliverables outlet is temporarily unavailable',
  cloudExportNoVideo: 'Final video not rendered yet — rerun the render step first',
  reviewLinkNeedSignIn: 'Not signed in — cannot create a review link',
  reviewShareLimitReached: 'Review link limit (10) reached',
  reviewRenderTimeout: 'Timed out waiting for the review package render',
  roleCardNoImagePath: 'No image path in the generation result',
  roleCardRefPathPlaceholder: '/outputs/... or drag an asset from the right',
  framesNoneGenerated: 'No per-second frames generated',
  cloudRevisionLoadFailed: 'Failed to read that revision',
  timelineDefaultName: '{name} Final Cut',
  workflowDefaultName: '{name} Workflow',
  workflowEpisodeDefaultName: '{name} · Episode Workflow',
  publishExitsNeedSignIn: 'Not signed in — cloud deliverables and review link outlets are unavailable',
  workflowInvalidJson: 'Not a valid JSON file',
  workflowMustBeObject: 'Workflow file must be a JSON object',
  workflowUnsupportedVersion: 'Unsupported workflow file version: {version}',
  workflowNeedsNodesEdges: 'Workflow file requires nodes and edges arrays',
  pipelineFallbackShot: 'Shot {n}',
  pipelineDeliverName: '{name} · Final Cut',
  voiceLongTaskTimeout: 'Long-sentence async synthesis timed out (task {taskId}): query with the same task_id later; do not resubmit',
  voiceTaskStatus: 'Voice task status: {status}',
  voiceSampleReadFailed: 'Failed to read the sample file',
  draftImportInterrupted: 'Import was interrupted — please import again',
  skillPackDefaultName: 'Skill Pack',
  hostErrNotSignedInCloudSkills: 'Not signed in to threevideo — sign in first, then fetch the cloud skill library',
  hostErrNotSignedInCloudSync: 'Not signed in to threevideo — sign in first, then sync cloud projects',
  hostErrNotSignedInReview: 'Not signed in to threevideo — review uploads go to the main site; sign in first from "Sign In"',
  hostErrNoTextModelService: 'The host does not provide a text model service',
  hostErrNoTextModelSplit: 'The host does not provide a text model service; automatic splitting is unavailable',
  hostErrSelectTextModel: 'Select a text model first',
  hostErrScriptOrBriefRequired: 'Write a script or a one-line idea first',
  hostErrGatewayCredentialsUnavailable: 'Gateway text credentials are unavailable',
  hostErrNoTextModelForSkill: 'No text model is available to rewrite the prompt with a skill',
  hostErrConfigureTextModelStoryboard: 'Configure a text model before generating the storyboard',
  hostErrSelectTextModelRewrite: 'Select a text model before generating the prompt',
  hostErrNoModelForReverse: 'Deep reverse engineering needs a text model — select one or configure a text model service',
  hostErrSelectTextModelExtract: 'Select a text model before extracting',
  hostErrSelectTextModelAuto: 'Select a text model before auto-generating roles / scenes / props',
  hostErrSelectTextModelRefine: 'Select a text model for partial replanning',
  hostErrNoTextModelRefine: 'The host does not provide a text model service; partial replanning is unavailable',
  hostErrConfigureTextModelFrames: 'Configure a text model before generating per-second keyframes',
  hostErrScriptOrBriefForPlan: 'Write a script or a one-line idea to let the model generate one',
  hostErrEpisodeSaveFailed: 'Failed to save this episode',
  hostErrModelNoEpisodePlan: 'The model returned no usable episode split',
  hostErrTaskNotFound: 'Task not found',
  hostErrTaskCancelled: 'Task cancelled',
  hostErrModelNoStoryboard: 'The model returned no usable storyboard',
  hostErrModelNoShots: 'Model decomposition produced no shots',
  hostErrModelNoShot: 'The model returned no usable shot',
  hostErrLocalReplanNeedsStoryboard: 'Partial replanning requires an existing storyboard',
  hostErrReviewNoProxyPath: 'The render has no output path — re-export the review package first',
  hostErrReviewNeedsVideo: 'This timeline has no video clips yet — add footage before exporting a review package',
  hostErrRenderNotReviewPackage: 'This render is not a review package — export as "Review Package" first, then upload',
  hostErrReviewNoFinishedPackage: 'No finished review package yet — export as "Review Package" first, then upload once ready',
  hostErrReviewNotesInvalidJson: 'Review notes file is not valid JSON',
  hostErrImportInvalidJson: 'Import failed: file is not valid JSON',
  hostErrNoSubtitleTrack: 'This timeline has no subtitle track (or the selected track is not a subtitle track)',
  hostErrSrtNoCues: 'No subtitle cues parsed from the SRT — check the timecode format (e.g. 00:00:01,000 --> 00:00:02,500)',
  hostErrNoStableBeat: 'No steady beat detected — try a BGM with a clearer drum pattern',
  hostErrCloudMediaOutputScope: 'Only final videos inside the outputs directory can be uploaded',
  hostErrBackgroundSchedulerMissing: 'The host background job scheduler is not installed',
  hostErrGenerationCancelled: 'Generation cancelled',
  hostErrGenerationNoOutput: 'The generation tool returned no output path',
  hostErrGenerationAdapterMissing: 'Generation capability is not installed: no image generation adapter is injected in this host',
  hostErrCropNeedsReference: 'cropScene needs at least one scene/reference image — attach a reference to the selected scene asset first',
  hostErrSkillSubmitNeedsTeam: 'Select a team before submitting',
  hostErrSkillSubmitEmpty: 'This pack contains no submittable entries',
  hostErrSkillReviewDecision: 'Review decision must be approve or reject',
  hostErrScriptImportDocxEmpty: 'No readable body text in this docx (it may be encrypted or not a Word document)',
  hostErrScriptImportPdfNoText: 'No readable text extracted from this PDF (it may be encrypted or damaged): use Word / txt instead, or run OCR first',
  hostErrScriptImportNoText: 'No readable text in the file',
  defaultsEditHint: 'Leave "Not set" to follow settings',
  defaultsStripHint: 'Applied automatically on generation',
  defaultsGroupMode: 'Media type',
  defaultsGroupImage: 'Image',
  defaultsGroupVideo: 'Video',
  defaultsGroupText: 'Text',
  defaultsGroupWatermark: 'Watermark',
  watermarkEnabled: 'Enable watermark',
  watermarkText: 'Watermark name',
  watermarkTextHint: 'Enter the watermark name (up to 40 characters). When enabled and saved, images and videos generated afterward will carry it; leave blank for no watermark.',
  watermarkTextPlaceholder: 'e.g. My Studio',
  watermarkNameRequired: 'Enter a watermark name before enabling the watermark.',
  watermarkOn: 'On',
  watermarkOff: 'Off',
  defaultWatermarkEnabled: 'Watermark',
  defaultWatermarkText: 'Watermark text',
  defaultsTextModelHint: 'Applies immediately; not part of saved defaults.',
  defaultTextModel: 'Text model',
  optModeText: 'Text',
  optModeImage: 'Image',
  optModeVideo: 'Video',
  optStylePhoto: 'Photo',
  optStyleIllustration: 'Illustration',
  optStyle3d: '3D render',
  optStyleAnime: 'Anime',
  optStyleInk: 'Ink painting',
  defaultsSaved: 'Defaults saved',
  defaultsCancel: 'Cancel',
  defaultsSave: 'Save defaults',
  defaultsEdit: 'Settings',
  defaultsSourceOverride: 'overridden',
  resourceUseUnit: 'artifacts',
  resourceUsedBy: 'Used by',
  resourceDetails: 'Details',
  resourceHideDetails: 'Hide details',
  resourceCreateHint: 'A name is enough to start — add the look photo later',

  resourceUnused: 'Not used by any artifact yet',
  statusImportedIdle: 'Imported (not running)',
  resourceMotionTrack: 'Motion track',
  paramTrack: 'Track resource',
  forceRemove: 'Delete anyway',
  hostHintRemote: 'Preview requires local access: /outputs is served on loopback only. Open this app via http://127.0.0.1:… instead.',
  none: 'not set',
  defaultMediaMode: 'Composer mode',
  defaultVideoDuration: 'Video duration',
  defaultVideoAspectRatio: 'Video ratio',
  defaultVideoProvider: 'Video provider',
  defaultImageStyle: 'Image style',
  defaultImageSize: 'Image size',
  defaultImageProvider: 'Image provider',
  defaultImageModel: 'Image model',
  defaultVideoModel: 'Video model',
  defaultVideoResolution: 'Resolution',
  defaultImageResolution: 'Resolution',
  defaultsTitle: 'Effective defaults',
  exportResult: 'Result',
  exportFailed: 'Export failed',
  exportDone: 'Exported',
  exportRunning: 'Exporting',
  exportCancel: 'Cancel export',
  exportStart: 'Export video',
  exportSpecHint: 'Actual output size and frame rate; changing the presets above updates it immediately',
  ffmpegRecheck: 'Re-check ffmpeg',
  ffmpegOk: 'ffmpeg',
  stylePosition: 'Position',
  stylePositionTop: 'Top',
  stylePositionMiddle: 'Middle',
  stylePositionBottom: 'Bottom',
  stylePositionBottomSafe: 'Bottom safe area',
  styleColor: 'Color',
  styleFontSize: 'Size',
  playhead: 'Playhead',
  previewNote: 'Sequence preview: picks the clip at the playhead, no transcoding. Export may differ by a frame or two.',
  previewIdle: 'No clip at this time',
  burnSubtitles: 'Burn subtitles into the video',
  pickAsset: 'Asset',
  timelineTitle: 'Timeline',
  subtitlePlaceholder: 'Subtitle text',
  timelineTotal: 'Total',
  clipDuration: 'Duration (ms)',
  clipStart: 'Start (ms)',
  timelineEmpty: 'No clips yet — add one with the controls below',
  timelineEmptyAction: 'Add from assets',
  dropRejectSubtitle: 'The subtitle track only takes subtitles',
  dropRejectAudio: 'The audio track takes video (audio extracted at export) or audio files; images have no audio to extract',
  dropRejectImage: 'Image assets cannot go on the video track yet — export and segment preview only handle video clips',
  dropRejectUnsupported: 'This asset type is not supported on the timeline',
  addSubtitle: 'Add subtitle',
  addClip: 'Add to track',
  trackSubtitle: 'Subtitle track',
  trackAudio: 'Audio track',
  trackVideo: 'Video track',
  templateReferenceRemake: 'Reference video remake (compare)',
  templateImageToVideo: 'Image -> video -> subtitle -> render',
  templateCopyToVideo: 'Copy -> storyboard -> image -> video',
  templateApply: 'Apply template',
  templateTitle: 'Template',
  runArtifacts: 'artifacts',
  statusSkipped: 'Skipped',
  runSkippedNoExecutor: 'this node has no executor in this version',
  runSkippedBlocked: 'skipped: an upstream node failed',
  runNone: 'No run yet',
  runTitle: 'Run',
  runRetry: 'Retry failed nodes',
  runCancel: 'Cancel run',
  runStart: 'Run workflow',
  runDisabledBusy: 'A run is already in progress',
  runDisabledEmpty: 'Add nodes from the library on the left first',
  runDisabledIssues: 'Fix the {count} workflow issue(s) before running',
  issuePlanned: 'planned node cannot run',
  issueCycle: 'graph has a cycle',
  issueDangling: 'edge points at a missing node',
  issueSelfLoop: 'node connects to itself',
  issuePort: 'port types do not match',
  issueRequired: 'required parameter is empty',
  issueShot: 'Shot {n}',
  validationOk: 'Workflow is runnable',
  validationTitle: 'Workflow check',
  issueFocusHint: 'click to highlight the node',
  paneCanvas: 'Workflow canvas',
  canvasEdgesCount: 'links',
  canvasNodesCount: 'nodes',
  canvasNodeLabel: 'Node name',
  canvasNodeLabelHint: 'Custom name; empty uses the node type',
  canvasRefsTitle: 'References',
  canvasRefsEmpty: 'No upstream references',
  canvasRefsHint: 'Upstream links are references; remove to disconnect.',
  canvasRefRemove: 'Remove reference',
  canvasPickPlaceholder: 'Choose a file',
  canvasPickSearch: 'Search name or file',
  canvasPickEmpty: 'No match',
  canvasPickAssetTitle: 'Choose asset',
  canvasPickResourceTitle: 'Choose resource',
  canvasPickNone: 'Clear selection',
  canvasPickNoFile: 'No file linked',
  canvasPickClearQuery: 'Clear search',
  canvasPickHint: '↑↓ navigate · Enter select · Esc close',
  canvasNoParams: 'This node has no parameters yet',
  canvasGeneratePromptHint: 'The shot prompt composed upstream is prepended; add only the extra wording you want.',
  canvasEffectivePrompt: 'Final prompt (exactly what is sent)',
  canvasShotActiveFor: 'Active for downstream',
  canvasSelfLoop: 'A node cannot connect to itself',
  nodeCreativeInput: 'Creative input',
  nodeScript: 'Script',
  nodeStoryboard: 'Storyboard',
  nodeAssetReference: 'Asset reference',
  nodeResourceReference: 'Resource reference',
  nodeMotionTrack: 'Motion track',
  nodeImageGenerate: 'Image generate',
  nodeVideoGenerate: 'Video generate',
  nodePreview: 'Preview',
  nodePublishAsset: 'Publish asset',
  nodeSubtitle: 'Subtitle',
  nodeRender: 'Render',
  nodeLipSync: 'Lip sync',
  nodeFaceSwap: 'Face swap',
  nodeVoiceSynthesize: 'Voice synthesize',
  plannedLipSync: 'Lip-sync is not available yet',
  plannedFaceSwap: 'Face swap is not available yet',
  plannedVoice: 'Voice metadata (synthesis is available from the audio tools)',
  nodeExternal: 'External node',
  paramExternalClass: 'Original type',
  paramExternalConfig: 'Original config (JSON)',
  externalNotRunnable: 'Imported from a ComfyUI / LiblibAI workflow; kept for reference but not runnable here',
  canvasExternalTag: 'External',
  canvasPalette: 'Node library',
  canvasLibraryHint: 'Search nodes',
  canvasLibraryEmpty: 'No node matches that search',
  canvasGroupInput: 'Prompts',
  canvasGroupStory: 'Storyboard & assets',
  canvasGroupGenerate: 'Generate',
  canvasGroupFinishPlanned: 'Finish & deliver (planned)',
  canvasNoExecutorTag: 'no executor',
  canvasNoExecutorHint: 'This node can be added and saved, but this version has no executor — runs skip it and produce no result.',
  canvasGroupPlanned: 'Reserved',
  canvasOnboardingTitle: 'Start from a template, run a whole chain',
  canvasOnboardingHint: 'Templates carry example copy and parameters — tweak a few words, then run.',
  canvasOnboardingBlank: 'Start from a blank canvas',
  canvasOnboardingImport: 'Import a ComfyUI / LiblibAI workflow',
  canvasOnboardingNodes: '{n} nodes',
  canvasAutoLayout: 'Auto layout',
  canvasQuickAdd: 'Add a node here',
  canvasQuickAddHint: 'Type a name, Enter to place',
  canvasRunNodeShort: 'Run only this node',
  canvasCached: 'cached',
  canvasProgress: 'Running {done}/{total}',
  canvasLibraryToggle: 'Collapse or expand the node library',
  canvasDragHint: 'Drag onto the canvas to place it where you drop it',
  canvasOutputPreview: 'Output preview',
  canvasAddToTimeline: 'Add to timeline',
  canvasAddToTimelineHint: 'Append this video output to the project timeline',
  timelineOpenCanvas: 'Open in canvas',
  timelineOpenCanvasHint: 'Jump to the node that produced this clip',
  timelineOpenCanvasMissing: 'Producing node not found on the canvas',
  retakeShot: 'Retake this shot',
  retakeShotMissing: 'Shot not found; cannot retake',
  episodeAddToTimeline: 'Add episode to timeline',
  episodeAddToTimelineHint: 'Append missing shots in order; existing clips stay untouched',
  episodeAddTimelineDone: 'Added {n} clips ({a} audio); {m} shots need media',
  timelineClipUpdates: '{n} clips can be updated',
  timelineClipUpdatesApply: 'Update these clips',
  timelineClipUpdatesDone: 'Updated {n} clips',
  timelineSelect: 'Switch timeline',
  timelineDuplicate: 'Duplicate as copy',
  timelineDuplicateDone: 'Duplicated as "{name}"; the original timeline is untouched.',
  canvasCloseInspector: 'Close parameters',
  canvasReplaceTemplate: 'Replace the canvas with this template?',
  canvasReplaceImport: 'Replace the canvas with the imported workflow?',
  canvasReplaceTitle: 'Replace canvas',
  canvasReplaceBody: 'The current graph will be replaced. You can undo with Ctrl/Cmd+Z.',
  canvasReplaceConfirm: 'Replace',
  canvasReplaceCancel: 'Cancel',
  workflowImportEpisode: 'Import this episode',
  workflowImportEpisodeHint: 'Map this episode\'s storyboard into a workflow (one graph per episode)',
  workflowImportEpisodeDone: 'Imported {name}',
  workflowImportEpisodeFailed: 'Import failed',
  workflowImportReplace: 'Importing replaces the current graph for this episode. Continue?',
  modelDefaultTag: 'default',
  modelDefaultHint: 'Default model: ',
  canvasStatusEmpty: 'Empty canvas',
  canvasStatusPlannedOnly: 'Only planned nodes — nothing is blocking a run, they are simply not wired yet',
  canvasAdd: 'Add to canvas',
  canvasParams: 'Node parameters',
  canvasFit: 'Fit view',
  canvasEmpty: 'Add nodes from the library on the left',
  canvasPlannedTag: 'not available',
  canvasAutoSave: 'Edits save automatically to this episode\'s workflow',
  canvasLogs: 'Logs',
  canvasMaximize: 'Fullscreen canvas',
  canvasRestore: 'Exit fullscreen',
  paramBrief: 'Creative brief',
  paramScript: 'Copy',
  paramShots: 'Shots',
  paramNote: 'Note',
  paramAsset: 'Asset',
  paramResource: 'Resource',
  paramPath: 'Selected file',
  paramShotId: 'Shot ID',
  paramModel: 'Model',
  paramVoice: 'Voice',
  paramSpeechInstruction: 'Tone instruction',
  paramSpeechSpeed: 'Speech rate',
  paramPrompt: 'Prompt',
  paramPromptSkill: 'Prompt helper skill',
  paramRatio: 'Aspect ratio',
  paramSize: 'Size',
  paramDuration: 'Duration (s)',
  paramResolution: 'Resolution',
  exportPreset: 'Export preset',
  exportPresetCustom: 'Custom spec',
  exportPresetKeepRatio: 'Keep preset ratio',
  exportPresetSave: 'Save as preset',
  exportPresetRemove: 'Delete preset',
  exportPresetNamePlaceholder: 'Preset name (1-40 chars)',
  paramReferenceVideo: 'Reference video',
  paramCompare: 'Also render a comparison clip',
  paramAssetName: 'Asset name',
  paramResourceName: 'Resource name',
  paramResourceDescription: 'Resource description',
  ratioSquare: '1:1',
  ratioPortrait: '3:4',
  ratioLandscape: '16:9',
  ratioVertical: '9:16',
  resolutionDefault: 'Model default',
  resolution480: '480P',
  resolution768: '768P',
  resolution2k: '2K',
  resolution1080: '1080P',
  publishPlatform: 'Platform',
  publishNone: 'No preset',
  publishMeta: 'Publish copy',
  publishTitle: 'Title',
  publishTitlePlaceholder: 'e.g. {project} · {episode}',
  publishDescription: 'Description',
  publishDescriptionPlaceholder: 'What the clip is about; {date} / {shots} also work',
  publishTags: 'Tags',
  publishTagsPlaceholder: 'Separate with spaces or commas',
  publishFiles: 'Deliverables',
  publishOk: 'Title and tags fit this platform.',
  publishSlices: 'Extra aspect ratios',
  publishSlicesHint: 'Each ratio is a separate render task with its own progress — not packed into the main export',
  publishSlicesSubmitted: 'Queued {n} slice renders',
  publishSlicesNone: 'None of the selected ratios can be derived from this timeline',
  publishSlicesFailed: 'Slice renders were not queued',
  exportAll: 'Export all episodes',
  exportAllRunning: 'Queueing…',
  exportAllHint: 'Queue one render per timeline in this project (each uses its own publish preset)',
  exportAllQueued: 'Queued {n} renders',
  reviewExport: 'Review copy',
  reviewExportHint: 'Export a review copy — proxy video (long edge 640, ~800k), same-name subtitles and <name>.review.json — so someone else can watch it. Local outputs only; nothing is uploaded.',
  reviewExportQueued: 'Review copy queued: {name} (subtitles and review.json land next to it)',
  reviewPackageReady: 'Review copy ready · {targets} shots · {notes} comments',
  reviewPackageNoSubtitle: 'This timeline has no subtitle clips, so no .srt is included',
  reviewUpload: 'Upload for review',
  reviewUploadHint: 'Upload this review copy to the review server and get one link to send. The link is the only credential — reviewers need no account. You can still export offline; upload is a separate step.',
  reviewUploading: 'Uploading…',
  reviewUploaded: 'Review link ready: {url} (copy it and send it out)',
  reviewUploadNoSubtitle: 'no subtitles uploaded',
  reviewUploadNotesSkipped: 'comments the server refused: ',
  reviewCopyLink: 'Copy',
  reviewCopied: 'Link copied',
  reviewCopyFailed: 'Could not write to the clipboard — select the link text and copy it manually',
  reviewNotes: 'Import comments',
  reviewNotesHint: 'Bring back what the reviewer wrote: paste the path to their .json file, or paste the JSON itself. Comments are checked against this timeline — unknown shots and out-of-range timecodes are refused, not guessed.',
  reviewNotesPlaceholder: 'Path to review.json, or paste the JSON',
  reviewNotesApply: 'Import',
  reviewNotesClose: 'Close',
  reviewNotesImported: 'Imported {added} comments ({duplicates} duplicates skipped)',
  reviewNotesRejected: '{n} not taken: {detail}',
  reviewNotesBadge: '{n} comments',
  reviewBoardTitle: 'Review comments',
  reviewBoardPending: 'Pending {n}',
  reviewBoardResolvedCount: 'Resolved {n}',
  reviewBoardOrphanCount: 'Target gone {n}',
  reviewBoardPendingOnly: 'Pending only',
  reviewBoardShowAll: 'Show all',
  reviewBoardEmpty: 'No comments yet. Export a review copy, then bring back what the reviewer sends with "Import comments".',
  reviewBoardOrphan: 'Shot no longer in the timeline',
  reviewBoardShot: 'Shot {n}',
  reviewBoardWhole: 'Whole timeline',
  reviewBoardGoTo: 'Jump to this moment',
  reviewBoardResolve: 'Mark resolved',
  reviewBoardReopen: 'Reopen',
  reviewBoardSaveFailed: 'Could not save comments: {detail}',
  reviewBoardAllResolved: 'Nothing pending — switch to "Show all" to review the resolved ones.',
  reviewBoardResolvedNote: 'Comment marked resolved',
  exportAllFailed: '{n} timelines could not be queued',
  exportAllNone: 'No timeline in this project has video content yet',
  rename: 'Rename',
  save: 'Save',
  cancel: 'Cancel',
  resourceNamePlaceholder: 'Name',
  notePlaceholder: 'Note (optional)',
  noResources: 'No resources in this series yet',
  addResource: 'Add resource',
  alreadyRegistered: 'Already registered in this series',
  previewOutput: 'Preview output',
  outputMissing: 'Output file is missing from the outputs folder',
  filterAll: 'All media',
  filterImage: 'Images',
  filterVideo: 'Videos',
  filterAudio: 'Audio',
  kindRole: 'Role',
  kindCostume: 'Costume',
  kindScene: 'Scene',
  kindProp: 'Prop',
  kindBrand: 'Brand',
  kindStyle: 'Style',
  kindVoice: 'Voice',
  sectionEpisode: 'Episode',
  episodeNone: 'No episode yet',
  episodeNo: 'Episode no.',
  episodeNoHint: 'Starts at 0; leave blank to keep the current number',
  episodeNew: 'New episode',
  episodeRename: 'Rename episode',
  episodeRemove: 'Delete episode',
  // P2：删除二次确认 + 重复剧集合并去重
  removeProjectConfirmTitle: 'Delete series "{name}"?',
  removeProjectConfirmBody: 'This also removes {episodes} episode(s), {shots} shot(s), {workflows} workflow(s) and {assets} registered asset(s).',
  removeEpisodeConfirmTitle: 'Delete episode "{name}"?',
  removeEpisodeConfirmBody: 'This also removes {segments} segment(s), {shots} shot(s), {refs} asset reference(s) and {workflows} workflow(s) in it.',
  removeIrreversible: 'This cannot be undone.',
  removeConfirmYes: 'Delete',
  removeConfirmNo: 'Cancel',
  dupeSeriesBadge: '{groups} groups · {n} series',
  dupeSeriesHint: 'Several series share the same name. Merge them before you lose track of which one holds your shots.',
  dupeSeriesMerge: 'Merge duplicates',
  dupeSeriesMergeTitle: 'Merge series named "{name}"',
  dupeSeriesMergeBody: 'Keep one series; its episodes and assets stay. The other {n} are deleted. Review each series before merging.',
  dupeSeriesKeep: 'Keep',
  dupeSeriesMergeDone: 'Merged {n} duplicate series into "{name}"',
  dupeSeriesNoDupes: 'No duplicate series names',
  // P3：输出目录
  outputDirChipUnset: 'Output folder not set',
  outputDirChipSet: 'Output folder',
  outputDirUnsetWarn: 'No output folder is set. Generated images and videos may fail to save, and finished-video export will fail. Set it before you start.',
  outputDirWarnStay: 'Go set it',
  outputDirWarnEnter: 'Enter anyway',
  outputDirDialogTitle: 'Output folder',
  outputDirDialogHint: 'The output folder comes from the plugin setting outputsDir (default ./outputs). To change it, edit that plugin setting and restart the app — it cannot be changed at runtime from here.',
  // 导演2：连续性检查
  continuityNoRef: 'Character "{name}" has no reference image - cross-shot looks may drift.',
  continuityMultiRole: 'Multiple roles ({names}) share this shot - competing references may break continuity.',
  continuityRemind: 'Before generating, check that first/last frames show the same character, wardrobe and props stay consistent, and lighting matches across shots.',
  continuityHint: 'Continuity check (advisory only, never blocks generation)',
  // 导演3：节奏标记
  beatTagLabel: 'Beat mark',
  beatTagNone: 'None',
  beatTagHook: 'Hook',
  beatTagSuspense: 'Suspense',
  beatTagTwist: 'Twist',
  beatTagClose: 'Payoff',
  beatTagHint: 'Mark the beat of each shot; the rhythm bar below shows the shape of the whole episode.',
  rhythmMarkedCount: '{n} of {total} shots marked',
  rhythmNoHook: 'No shot marked as Hook - the golden first 3 seconds need a hook.',
  rhythmNoClose: 'No shot marked as Payoff - the ending needs a button / cliffhanger.',
  rhythmDistribution: 'Rhythm map',
  episodeResourcesSelected: 'This episode',
  episodeResourcesAll: 'Series resources',
  episodeResourcesAllHint: 'Every resource registered in this series, including ones no episode uses yet — keep them here as spares.',
  episodeRefsHint: 'References only — nothing is copied.',
  episodeRefsEmpty: 'Nothing added to this episode yet.',
  episodeRefsBrowse: 'Browse all series resources',
  episodeRefMissing: 'Missing reference',
  episodeRefCategory: 'Category',
  episodeCategoryUngrouped: 'Ungrouped',
  episodeCategorySynced: 'Category synced across this series.',
  episodeAddResource: 'Add to episode',
  episodeAddAsset: 'Add asset to episode',
  episodeAssetTag: 'Asset',
  episodeWorkspaceTitle: 'Episode workspace',
  episodeScriptSaved: 'Saved',
  episodeScriptDirty: 'Unsaved',
  episodeScriptSaving: 'Saving…',
  episodeScriptFailed: 'Save failed',
  episodeTotalDuration: '{n}s total',
  episodeCardTitle: 'This episode card',
  episodeCardHint: 'A logline is required; goal, conflict, payoff and hook each say one concrete thing. Tick "Paywall" for the paid cliffhanger episode. Filled by the model on generation, editable here.',
  episodeCardLogline: 'Logline',
  episodeCardGoal: 'Goal',
  episodeCardConflict: 'Conflict',
  episodeCardPayoff: 'Payoff',
  episodeCardHook: 'Hook',
  episodeCardPaywall: 'Paywall',
  episodeCardFailed: 'Failed to save the episode card',
  episodeOutlineTitle: 'Outline',
  episodeOutlineHint: 'Turn the script or a one-line idea into an outline and create the episodes in one go (title + card). They show up in the episode dropdown right away; write each episode afterward.',
  episodeOutlineCount: 'Episodes (blank = auto)',
  episodeOutlineSuggest: 'Suggest count',
  episodeOutlineSuggesting: 'Suggesting…',
  episodeOutlineSuggested: 'Suggested: {episodes} episode(s), {segments} segments each, {shots} shots each — edit the count above before generating',
  episodeOutlineGenerate: 'Generate & create',
  episodeOutlineGenerating: 'Generating…',
  episodeOutlineGenerated: 'Created {n} episode(s) from the outline — switch in the dropdown above',
  episodeOutlineEmptyRows: 'No usable rows in the outline — no episode was created',

  episodeOutlineFailed: 'Outline step failed',
  episodeOutlineNoModel: 'Pick a text model first',
  episodeOutlineNoScript: 'Write the script first — the count is estimated from it',
  rhythmTitle: 'Rhythm check',
  rhythmRun: 'Run rhythm check',
  rhythmRunning: 'Checking…',
  rhythmChecked: '{n} episode(s) checked',
  rhythmEmpty: 'No structural gaps found',
  rhythmWarn: 'Missing',
  rhythmHint: 'Hint',
  rhythmSkipped: 'Skipped ({n})',
  rhythmFailed: 'Rhythm check failed',
  sceneHeadingTitle: 'Scene',
  sceneIntExt: 'Int/Ext',
  sceneUnset: 'Unset',
  sceneInt: 'Interior',
  sceneExt: 'Exterior',
  sceneIntExtValue: 'Int/Ext',
  sceneLocation: 'Location',
  sceneTimeOfDay: 'Time',
  sceneTimeDay: 'Day',
  sceneTimeNight: 'Night',
  sceneTimeDawn: 'Dawn',
  sceneTimeDusk: 'Dusk',
  sceneCharacters: 'Characters (comma separated)',
  segmentTitle: 'Segments',
  segmentAdd: 'Add segment',
  segmentEmpty: 'No segments yet — add one and write its prompt.',
  segmentName: 'Segment {n}',
  segmentExpand: 'Expand segment',
  segmentCollapse: 'Collapse segment',
  segmentPromptLabel: 'Segment prompt',
  segmentPromptPlaceholder: 'Within these seconds: who, where, what happens…',
  segmentDurationLabel: 'Seconds',
  segmentSkillLabel: 'Select segment skill',
  segmentTextModel: 'Text model for storyboard',
  segmentVideoTooLong: 'One-click video supports up to 30s per segment. Split it into shots first to generate a longer video.',
  skillsPaneTitle: 'Skill libraries',
  skillsPaneDesc: 'Director / Reverse / Production / Stage (local); Cloud: import from threevideo.',
  skillKindDirector: 'Director library',
  skillKindReverse: 'Reverse library',
  skillKindProduction: 'Production library',
  skillKindStage: 'Stage skills',
  skillKindDirectorDesc: 'Prompt → professional storyboard',
  skillKindReverseDesc: 'Image / short clip → editable prompt',
  skillKindProductionDesc: 'Script → episodes, segments, shots and entity setup',
  skillKindStageDesc: 'Per-stage skills: planning, storyboard, assets and review',
  skillImportLabel: 'Import skill',
  skillImportPlaceholder: 'Local path, or https://…/skill.json',
  skillImportAction: 'Import',
  skillImportDone: 'Imported {name}',
  skillImportFailed: 'Import failed',
  skillBuiltin: 'Built-in',
  skillDisabled: 'Disabled',
  skillToggleOn: 'Enable',
  skillToggleOff: 'Disable',
  skillRemove: 'Delete',
  skillReveal: 'Open folder',
  skillEmpty: 'No skills in this library yet',
  skillLoadFailed: 'Could not read the skill library',
  skillRemoveConfirm: 'Delete {name}? A backup is kept under _backup first.',
  skillRemoved: 'Deleted {name}',
  skillCreateToggle: 'Create manually',
  skillNameLabel: 'Name',
  skillNamePlaceholder: 'e.g. Realistic commercial storyboard',
  skillDescriptionLabel: 'Description',
  skillDescriptionPlaceholder: 'What this skill is for (optional)',
  skillPromptLabel: 'Prompt template',
  skillPromptPlaceholder: 'Paste the skill prompt…',
  skillSaveAction: 'Save skill',
  skillSaved: 'Saved {name}',
  skillBuiltinReadonly: 'Built-in skills are read-only; they can only be disabled',
  skillPackTitle: 'Skill pack',
  skillPackDesc: 'Bundle skills, prompts and workflow templates into one .json, then import it on another machine.',
  skillPackName: 'Pack name',
  skillPackVersion: 'Version',
  skillPackAuthor: 'Author (optional)',
  skillPackAuthorLine: 'by {author}',
  skillPackIncludeBuiltins: 'Include built-in skills (self-contained pack)',
  skillPackExport: 'Export pack',
  skillPackExported: 'Saved to {path}',
  skillPackSummary: '{skills} skills · {prompts} prompts · {workflows} templates',
  skillPackImportPlaceholder: 'Path to a skill pack .json',
  skillPackInspect: 'Preview',
  skillPackDoImport: 'Import',
  skillPackConflicts: '{count} entries clash by id and will be imported as copies',
  skillPackChecksumBad: 'Content does not match its checksum',
  skillPackImported: 'Imported {skills} skills / {prompts} prompts / {workflows} templates',
  skillPackCopied: '{count} imported as copies (nothing was overwritten)',
  skillPackFailed: 'Skill pack failed',
  skillCloudTab: 'Cloud library',
  skillCloudDesc: 'Pull skill packs and entries from the threevideo site. Sign in to threevideo first.',
  skillCloudPacksTitle: 'Cloud skill packs',
  skillCloudPacksDesc: 'Import a whole pack: skills, prompts, and workflow templates.',
  skillCloudEmpty: 'No cloud packs are visible to this account yet.',
  skillCloudSync: 'Import pack',
  skillCloudSynced: 'Imported cloud pack {name} v{version}: {skills} skills / {prompts} prompts / {workflows} templates',
  skillCloudFailed: 'Cloud library failed',
  skillCloudSubscribed: 'Subscribed',
  skillCloudOutdated: 'Update available',
  skillCloudDefinitionsTitle: 'Cloud skill entries ({count})',
  skillCloudDefinitionsDesc: 'Filter and import one at a time. Same-id entries are imported as copies; your local edits are kept.',
  skillCloudDefKindLabel: 'Library',
  skillCloudDefCategoryLabel: 'Category',
  skillCloudCategoryAll: 'All',
  skillCloudDefSearchPlaceholder: 'Search name / description / tag',
  skillCloudDefEmpty: 'No entries match these filters.',
  skillCloudDefCount: 'Showing {shown} of {total}',
  skillCloudDefMore: 'Show 30 more',
  skillCloudImportOne: 'Import entry',
  skillCloudImportedOne: 'Imported {name}',
  skillCloudImportedOneCopy: 'Imported {name} as a copy (local version kept)',
  skillCloudSubscribeFailed: 'Imported locally, but the subscription was not recorded',
  skillCloudSubmitLabel: 'Submit to team',
  skillCloudSubmitPlaceholder: 'Path to a skill-pack .json',
  skillCloudSubmitAction: 'Submit for review',
  skillCloudSubmitDone: 'Submitted {name} v{version} for review ({skills} skills / {prompts} prompts / {workflows} templates). It stays private until a teammate approves it.',
  skillCloudSubmitNoTeams: 'You are not in any team yet: submissions need a team to review them.',
  skillCloudTeamsFailed: 'Could not load your teams',
  skillCloudSubmitRejected: 'These entries were not submitted',
  skillCloudReviewTitle: 'Submissions waiting for review',
  skillCloudReviewEmpty: 'Nothing is waiting for review in this team.',
  skillCloudReviewRefresh: 'Reload',
  skillCloudReviewOpen: 'Read',
  skillCloudReviewClose: 'Collapse',
  skillCloudReviewApprove: 'Approve',
  skillCloudReviewReject: 'Reject',
  skillCloudReviewNote: 'Review note (required to reject)',
  skillCloudReviewNoteRequired: 'Write why it is rejected: the author needs it to revise.',
  skillCloudReviewApproved: 'Approved {name} v{version}: it is now visible to the team.',
  skillCloudReviewRejectedDone: 'Rejected {name} v{version}: the note goes back to the author.',
  skillCloudReviewFailed: 'Review failed',
  skillCloudReviewPending: 'Pending',
  skillCloudReviewRejectedState: 'Rejected',
  skillCloudReviewSelf: 'Self-reviewed',
  skillCloudReviewAuthorNote: 'Author note',
  skillCloudPromote: 'Promote to official',
  skillCloudPromoted: 'Promoted {name} v{version} into the official library.',
  skillCloudPromoteFailed: 'Promotion failed',
  skillsHint: 'Skills live under skills/ in the workbench data directory; built-in skills are read-only but can be disabled.',
  skillsRefresh: 'Refresh',
  skillInsert: 'Insert skill',
  skillInsertHint: 'Selected skills appear in the text area; delete the token to show it here again',
  quickTabProduce: 'Content production',
  quickTabPrompt: 'Extract prompts',
  // ---- 快速创作简化版（QUICK-CREATE-REDESIGN v1.2 §4）----
  quickRefsLabel: 'References',
  referenceImageTag: 'Reference {n}',
  quickRefsBase: 'Base',
  quickRefsAdd: 'Add',
  quickRefsEmptyHint: 'Reference images — multiple allowed; drag thumbnails to reorder.',
  quickAdvanced: 'Advanced settings',
  quickAdvancedDefaults: 'Current: {model} · {size}',
  quickAdvancedHint: 'Uses the default settings',
  quickGenShortcut: 'Ctrl/⌘ + Enter',
  quickSkillLabel: 'Skill',
  quickSkillNone: 'Skill selection (optional)',
  promptSkillExpand: 'Prompt expansion',
  promptSkillOptimize: 'Prompt optimization',
  promptSkillVisualize: 'Visual description',
  promptSkillVideoAssist: 'Video prompt assist',
  generateRewriteFailed: 'Skill rewrite failed',
  generateRewriteEmpty: 'The rewritten prompt is empty',
  generateRewriting: 'Rewriting...',
  generateUseSelectedImageHint: 'Select an image asset in the Assets panel first, then click to use it.',
  generateUseSelectedVideoHint: 'Select a video asset in the Assets panel first, then click to use it.',
  projectSyncPullHint: 'No cloud project or local baseline yet: submit to the cloud first, then pull a copy.',
  projectSyncInspectHint: 'Enter a project package folder first, then inspect.',
  projectSyncImportPackageHint: 'Enter a project package folder first, then import.',
  skillImportNeedsSource: 'Enter a local path or https://.../skill.json first.',
  skillImportEntryHint: 'Import one skill from a local path or URL; no overwrite of skills you have edited.',
  skillPackEntryHint: 'Bundle skills, prompts and workflow templates into one .json for moving to another machine.',
  skillCreateEntryHint: 'Write a new skill by hand: name, prompt and description, saved into this library.',
  skillPackInspectHint: 'Enter the path to a skill pack .json file first, then inspect.',
  skillPackImportHint: 'Inspect the pack and confirm it is compatible first, then import.',
  timelineAddClipHint: 'Pick an asset from the dropdown first, then add it to the track.',
  timelineAddSubtitleHint: 'Type subtitle text first, then add it to the track.',
  timelineBatchSubtitlesHint: 'Paste a script first, then split it into subtitles.',
  timelineExportCancelHint: 'Only available while an export is running.',
  voiceCloneNeedsSample: 'Pick a sample audio file and enter a voice name first.',
  episodeResourceNoPreview: 'No reference image yet - nothing to preview.',
  studioSkillLabel: 'Reverse skill',
  studioSources: 'References',
  studioSourcesHint: 'Local media or video URLs; at most 8.',
  studioSourcesEmpty: 'No references yet — add images, videos, or a video URL.',
  studioSourcesMissing: 'Nothing to reference yet: generate an image or video first, register outputs as media, or paste a video URL.',
  studioSourceAsset: 'Library',
  studioSourceOutput: 'Output',
  studioSourceLimit: 'At most {n} references',
  studioAddSource: 'Add reference',
  studioAddUrl: 'Add URL',
  studioUrlLabel: 'Video URL',
  studioUrlPlaceholder: 'Paste a video URL (Douyin / Bilibili / YouTube / Xiaohongshu…)',
  studioUrlHint: 'Resolved and downloaded by the video-downloader Skill; direct video URLs (MP4 etc.) also work. The video is saved to outputs.',
  studioUrlInvalid: 'Enter an http(s) video URL',
  studioUrlDuplicate: 'This URL is already added',
  studioRulesLabel: 'Extraction key points',
  studioRulesPlaceholder: 'For example: focus on character look, camera language and lighting; ignore watermarks and subtitles.',
  studioReaVideo: 'Deep reverse (rea-video)',
  studioReaVideoHint: 'rea-video deep reverse for videos: forensics + per-shot prompts (Markdown). Ignores the selected reverse skill. Uses the local CLI when available, otherwise the text model. First run may download models.',
  studioModelLabel: 'Text model',
  studioModelEmpty: 'Default (app vision model)',
  studioExtractAction: 'Extract prompts',
  studioExtracting: 'Extracting…',
  studioExtracted: 'Merged {n} prompt segment(s)',
  studioExtractFailed: 'Extraction failed',
  studioExtractCancelled: 'Extraction cancelled — the previous prompt is kept.',
  studioExtractEmpty: 'Nothing usable was extracted. Try another text model or adjust the key points.',
  studioExtractPartial: 'Merged {ok} result(s); {failed} reference(s) failed',
  studioExtractCancel: 'Cancel',
  studioExtractingProgress: 'Extracting {done}/{total}…',
  studioCopied: 'Copied to clipboard',
  studioCopyFailed: 'Could not copy',
  generatePromptAddLibrary: 'Save to library',
  promptLibraryPaneTitle: 'Prompt library',
  promptLibraryDesc: 'Reusable prompts: search, filter, edit, delete, and send one to the generation box.',
  promptLibrarySearch: 'Search prompts',
  promptLibraryAll: 'All categories',
  promptLibraryScopeLabel: 'Scope',
  promptLibraryScopeAll: 'All prompts',
  promptLibraryScopeEpisode: 'This episode',
  promptLibraryScopeProject: 'Series-wide',
  promptLibraryScopeHint: 'Series-wide prompts are not tied to one episode. Click "To this episode" on a row to bind it to the current episode.',
  promptLibraryAssignEpisode: 'To this episode',
  promptLibraryAssigned: 'Assigned to this episode: {name}',
  promptLibraryEpisodeSaved: 'Saved to this episode: {name}',
  promptLibraryEpisodeNeedsOne: 'Pick an episode first — episode prompts belong to one episode.',
  promptLibraryNew: 'New',
  promptLibraryRefresh: 'Refresh',
  promptLibraryEmpty: 'No prompts yet. Add one here or save a prompt from elsewhere.',
  promptLibraryFilteredEmpty: 'No prompts match this filter',
  promptLibraryApply: 'Use',
  promptLibraryApplyTitle: 'Loads into the image prompt box only; does not change library scope',
  promptLibraryDelete: 'Delete',
  promptLibraryDeleteConfirm: 'Delete this prompt? This cannot be undone.',
  promptLibraryCancel: 'Cancel',
  promptLibraryConfirm: 'Delete',
  promptLibrarySave: 'Save',
  promptLibrarySaved: 'Prompt saved',
  promptLibraryAdded: 'Added to the prompt library',
  promptLibraryRemoved: 'Prompt deleted',
  promptLibraryLoadFailed: 'Could not load the prompt library',
  promptLibrarySaveFailed: 'Could not save the prompt',
  promptLibraryDeleteFailed: 'Could not delete the prompt',
  promptLibraryEditorTitle: 'Edit prompt',
  promptLibraryNewTitle: 'New prompt',
  promptLibraryContentLabel: 'Content',
  promptLibraryContentPlaceholder: 'Write the prompt here…',
  promptLibraryCategoryLabel: 'Category',
  promptLibraryUntitled: 'Untitled prompt',
  promptLibraryCount: '{n} prompts',
  promptCategoryGeneral: 'General',
  promptCategoryCharacter: 'Character',
  promptCategoryScene: 'Scene',
  promptCategoryShot: 'Shot',
  promptCategoryCamera: 'Camera',
  promptCategoryDialogue: 'Dialogue',
  promptCategorySound: 'Sound',
  promptCategoryStyle: 'Style',
  promptCategoryOther: 'Other',
  studioNoEpisode: 'Create an episode first',
  studioLoadFailed: 'Could not load the prompt studio',
  shotRefAdd: 'Pick image / video for this shot',
  shotRefImagesHint: '{n} reference image(s) will be sent with image generation',
  shotRefImagesNone: 'No usable reference image in these refs',
  shotRefImagesTitle: 'References feed image generation only; video still starts from your video prompt',
  shotRefSkipped: '{n} ref(s) skipped (no reference image / not an image)',
  shotPromptSubjectsHint: 'Shot prompt will include {n} linked resource text description(s) (names / notes, not images)',
  shotPromptSubjectsTitle: 'Linked resource names and notes are appended to the shot prompt; video stays on your video prompt',
  shotMultiRoleRoles: 'Multiple characters in this shot: {names}',
  shotMultiRoleHint: 'Several characters\' reference images compete here. Generation still runs; consider keeping one lead per shot and letting the others appear without a reference.',
  episodeSyncWorkflow: 'Sync to workflow',
  episodeSyncWorkflowHint: 'Map the latest storyboard into this episode\'s workflow (repeat to refresh)',
  episodeSyncWorkflowDone: 'Storyboard synced to {name}',
  episodeSyncWorkflowFailed: 'Sync failed',
  episodeExport: 'Export this episode',
  episodeExportDone: 'Episode exported to {path}',
  episodeExportFailed: 'Export failed',
  screenplayExport: 'Export screenplay pack',
  screenplayExportHint: 'Write episode table, character sheets, scene table and continuity checklist as one Markdown file (text only, no model; missing fields show a dash).',
  screenplayExportDone: 'Screenplay pack written to {path}',
  episodeImport: 'Import episode',
  episodeImportHint: 'Pick the episode.json from "Export this episode"; import always creates a new episode and never overwrites existing ones',
  episodeImportDone: 'Imported as episode {no} · {title}',
  episodeImportFailed: 'Import failed',
  segmentRefsLabel: 'References',
  segmentRefsEmpty: 'No references yet — pick images or videos from the asset library.',
  segmentAddRef: 'Add reference',
  segmentRefSearch: 'Search images or videos',
  segmentRefPickerEmpty: 'No images or videos to add',
  segmentRefImages: 'Images',
  segmentRefVideos: 'Videos',
  segmentRefResource: 'resource',
  segmentRefRoles: 'Characters',
  segmentRefScenes: 'Scenes',
  segmentRefProps: 'Props',
  segmentRefCostumes: 'Costumes',
  segmentRefOthers: 'Other',
  segmentGenerateAllImages: 'Generate all images',
  segmentGenerateAllImagesDone: 'Generated {done}/{total} images.',
  segmentGenerateAllVideosDone: 'Queued {done}/{total} videos — follow the task list.',
  segmentRemove: 'Delete segment',
  segmentSaveFailed: 'Segment save failed',
  segmentAddFailed: 'Could not add the segment',
  segmentRemoveFailed: 'Could not delete the segment',
  segmentStoryboardPlan: 'Generate storyboard',
  segmentStoryboardNone: 'No storyboard yet — generate one from this segment’s prompt.',
  segmentPlanDisabledHint: 'Add this segment’s prompt first, then generate the storyboard.',
  segmentGenImagesDisabledHint: 'Generate the storyboard for this segment first, then you can generate images for its shots.',
  storyboardSave: 'Save storyboard',
  shotName: 'Shot {n}',
  shotGenerateImage: 'Generate image',
  shotTakeLabel: 'Take',
  shotTakeImage: 'Image',
  shotTakeVideo: 'Video',
  shotGenerateVideo: 'Generate video',
  shotGenerating: 'Generating…',
  shotQueuePosition: 'Queued #{n}',
  shotQueueCancelHint: 'Click to drop this queued task (already-sent requests keep running)',
  segmentQueueStatus: 'Running {running} · queued {queued} · done {done}/{total}',
  segmentQueueCancel: 'Cancel all',
  segmentQueueCancelQueued: 'Cancel queued ({n})',
  segmentQueueCancelQueuedHint: '{n} already generating — submitted requests cannot be stopped and will still be billed',
  segmentQueueRetry: 'Retry {n} failed',
  segmentQueueProviders: 'Served by {list}',
  segmentQueueStalling: 'Last {n} runs failed in a row — check the provider (quota / rate limit / network) before retrying.',
  shotRunsOn: 'Ran on {provider}',
  shotImageDone: 'Shot {n} image generated.',
  shotImageQueued: 'Shot {n} image queued — follow the task list.',
  shotVideoQueued: 'Shot {n} video queued — follow the task list.',
  shotGenerateFailed: 'Generation failed',
  refInsertToken: 'Append [@{n}] to the prompt',
  brandName: 'Three Video',
  brandTagline: 'Media production workbench',
  dockTitle: 'Media studio',
  statResources: 'Resources',
  generateParamAuto: 'Auto (use current defaults)',
  generateImageModel: 'Image model',
  generateVideoModel: 'Video model',
  generateVideoResolution: 'Resolution',
  generateModelCatalogUnavailable: 'Model catalog unavailable — only "Auto" can be used',
  modelNotInProviderCatalog: 'not listed by provider',
  generateResultTitle: 'This result',
  generateResultSource: 'Source: {value}',
  generateResultSourceUnknown: 'Source unknown',
  generateResultView: 'View',
  generateResultAsReference: 'Use as reference',
  generateResultDismiss: 'Dismiss result',
  assetSearchPlaceholder: 'Search name / prompt / model',
  storageUsageLabel: 'All registered assets',
  storageUsageFiles: 'files',
  storageUsageLoading: 'reading…',
  storageRevealFolder: 'Show in folder',
  storageRevealFailed: 'Could not open the file manager — open this path manually: {path}',
  assetSortLabel: 'Sort',
  assetSortNewest: 'Newest first',
  assetSortOldest: 'Oldest first',
  assetSortLargest: 'Largest first',
  assetSortName: 'By name',
  assetSearchEmpty: 'No matching assets (try clearing the search)',
  previewAsReference: 'Use as reference',
  previewAsLastFrame: 'Use as last frame',
  previewAsReferenceVideo: 'Use as reference video',
  previewSentReference: 'Added to reference images',
  previewSentLastFrame: 'Set as last frame',
  previewSentReferenceVideo: 'Set as reference video',
  storyboardNeedsShotsForPipeline: 'No shots yet — plan the storyboard first, then build the pipeline',
  taskErrorShow: 'Why it failed',
  taskErrorHide: 'Hide reason',
  taskErrorHint: 'Show the upstream error for this failed task',
  railAssets: 'Media assets',
  railSkills: 'Skill libraries',
  railTasks: 'Tasks',
  railHealth: 'Library health',
  railDefaults: 'Effective defaults',
  statusReady: 'Ready',
  monitorProgram: 'Program',
  transportPlay: 'Play',
  timelineZoom: 'Zoom',
  trackVideoId: 'V1',
  transcribePick: 'Pick an audio/video clip to transcribe',
  transcribeClean: 'Clean up text',
  transcribeCleanHint: 'Add sentence punctuation and spaces between Chinese and English/numbers',
  transcribeSplit: 'Split long sentences',
  transcribeSplitHint: 'Split long cues at punctuation; split timings are estimated by character count',
  transcribeRun: 'Transcribe',
  transcribing: 'Transcribing…',
  transcribeDone: 'Added {n} subtitle lines',
  transcribeNoTiming: 'The service returned text without timings — cannot build a subtitle track.',
  transcribeFailed: 'Transcription failed',
  transcribeHint: 'Sends this clip’s audio to the speech service and appends timed subtitles',
  trackAudioId: 'A1',
  trackSubtitleId: 'S1',
  paneError: 'This panel hit an error',
  paneErrorRetry: 'Retry',
  canvasUndo: 'Undo',
  canvasRedo: 'Redo',
  canvasCopy: 'Copy nodes',
  canvasPaste: 'Paste nodes',
  canvasImportWorkflow: 'Import workflow',
  canvasExportWorkflow: 'Export workflow',
  canvasImportWorkflowDone: 'Workflow imported: {n} nodes',
  canvasImportWorkflowFailed: 'Workflow import failed',
  canvasPasteEmpty: 'Clipboard is empty — select nodes and copy first',
  canvasDeleteSelected: 'Delete selected nodes',
  canvasRunNode: 'Run only this node (no downstream)',
  canvasSelected: 'selected',
  nodeErrorDetails: 'Error details',
  clipDuplicate: 'Duplicate clip',
  transportPause: 'Pause',
  clipResizeStart: 'Drag to change clip start',
  timelineClipMissingAsset: 'Missing asset on this machine',
  clipResizeEnd: 'Drag to change clip duration',
  fps: 'FPS',
  clipSpeed: 'Speed',
  clipSpeedCurve: 'Speed curve',
  speedCurveLinear: 'Constant',
  speedCurveIn: 'Slow start',
  speedCurveOut: 'Slow end',
  speedCurveInOut: 'Slow both ends',
  speedCurveHint: 'Clip length stays the same; only the pacing inside changes. Preview plays at the average speed, the export follows the curve.',
  clipFade: 'Fade (ms)',
  clipTransition: 'Transition',
  clipTransitionDuration: 'Transition duration (ms)',
  clipCrop: 'Crop',
  clipCropX: 'Crop X',
  clipCropY: 'Crop Y',
  clipCropW: 'Crop width',
  clipCropH: 'Crop height',
  clipCropRemove: 'Remove crop',
  kfTitle: 'Keyframes',
  kfAdd: 'Add keyframe',
  kfAddHint: 'Adds a keyframe at the playhead',
  kfEmpty: 'No keyframes yet: add one at the playhead, then a second one to animate.',
  kfTime: 'Time (ms)',
  kfScale: 'Zoom',
  kfOpacity: 'Opacity',
  kfOffsetX: 'Pan X (%)',
  kfOffsetY: 'Pan Y (%)',
  kfVolume: 'Volume',
  kfEase: 'Ease',
  kfEaseLinear: 'Linear',
  kfEaseIn: 'Ease in',
  kfEaseOut: 'Ease out',
  kfEaseInOut: 'In-out',
  kfHint: 'Empty cell = that property has no keyframe there. One keyframe alone holds that value for the whole clip. Ease applies from this keyframe to the next; exported as ffmpeg expressions.',
  colorPreset: 'Look',
  colorPreset_none: 'None',
  colorPreset_warm: 'Warm',
  colorPreset_cool: 'Cool',
  colorPreset_mono: 'Mono',
  colorPreset_vivid: 'Vivid',
  colorPreset_film: 'Film',
  colorBrightness: 'Brightness',
  colorContrast: 'Contrast',
  colorSaturation: 'Saturation',
  colorHue: 'Hue',
  colorLut: 'LUT (.cube)',
  colorLutHint: 'File name in the outputs folder; applied after the look. Missing file is skipped with a warning',
  subtitlePreset: 'Preset',
  subtitleFontFile: 'Font file',
  subtitleFontFileHint: 'Absolute path to a local .ttf/.otf/.ttc; falls back to the built-in font if missing',
  subtitlePreset_plain: 'Plain',
  subtitlePreset_outline: 'Outline',
  subtitlePreset_box: 'Box',
  subtitlePreset_flower: 'Pop',
  subtitlePreset_vertical: 'Vertical-safe',
  subtitlePresetApplyAll: 'Apply "{preset}" to all ({count})',
  subtitlePresetApplyAllHint: 'Style presets only touch styles; the vertical-safe layout template also sets size and position',
  subtitlePresetApplyAllDone: 'Applied "{preset}" to {count} subtitle clips',
  subtitlePresetApplyAllDoneSame: 'Applied "{preset}" to {count} subtitle clips; {same} already used it',
  subtitlePresetApplyAllNoop: 'All {count} subtitle clips already use "{preset}" — nothing changed',
  subtitleSpeakerColors: 'Color by speaker',
  subtitleSpeakerColorsHint: 'Same speaker, same color; speaker comes from the clip field or a "Name:" prefix, narration stays white',
  subtitleSpeakerColorsDone: 'Colored {count} subtitle clips across {speakers} speakers',
  subtitleSpeakerColorsNoop: 'Those {speakers} speakers already use these colors — nothing changed',
  subtitleSpeakerColorsNone: 'No speaker found: clips have neither a speaker field nor a "Name:" prefix',
  subtitleOutline: 'Outline (px)',
  subtitleOutlineColor: 'Outline color',
  subtitleBackground: 'Background',
  subtitleBackgroundOpacity: 'Background opacity',
  trackFade: 'Fade',
  audioTools: 'Audio tools',
  trackCutPoints: 'Cut points',
  cutPointAdd: 'Mark',
  cutPointClear: 'Clear',
  cutPointExists: 'A cut point already sits at {time}',
  cutPointFull: 'At most {max} cut points — clear some first',
  cutPointOutOfRange: 'Cut points only cover 0–30 min — move the playhead back',
  cutPointCleared: 'Cleared {count} cut points',
  trackBeatGrid: 'Beats',
  beatGridNone: 'not detected',
  beatDetect: 'Detect beats',
  beatDetecting: 'Detecting…',
  beatDetectDone: 'Found {bpm} BPM — beat lines are on the lane and clip edges snap to them',
  beatDetectFailed: 'Beat detection failed',
  beatDetectNoClip: 'This track has no audio clip yet — add a BGM clip first',
  beatGridClear: 'Clear beats',
  beatGridCleared: 'Cleared the beat grid',
  beatGridHint: 'Analyse this track\'s audio for BPM and the first-beat position (runs on this machine, no network). Beat lines snap clip handles; manual cuts stay untouched.',
  preflightRun: 'Pre-export check',
  preflightRunning: 'Checking…',
  preflightHint: 'First checks whether the timeline can export, then scans the media for black frames, long silences and clipping. The scan decodes media, so it only runs when you click.',
  preflightFailed: 'Pre-export check failed',
  preflightQcNone: 'No black frames, long silences or clipping found',
  preflightJump: 'Jump the playhead to this problem',
  colorApplyEpisode: 'Apply to episode',
  colorApplyEpisodeHint: 'Write this clip\'s grade onto every video clip in this timeline (subtitle and audio clips are untouched)',
  colorClearEpisode: 'Clear episode grade',
  colorClearEpisodeHint: 'Remove the grade from every video clip in this timeline',
  colorApplyConfirm: 'This overwrites the grade on {n} clips — apply anyway?',
  colorClearConfirm: 'This clears the grade on {n} clips — continue?',
  colorApplyConfirmGo: 'Apply anyway',
  colorApplyDone: 'Applied the grade to {n} clip(s)',
  colorClearDone: 'Cleared the grade on {n} clip(s)',
  colorApplyNone: 'No video clip needs this grade',
  colorClearNone: 'No clip in this episode has a grade',
  colorSkipped: '{n} subtitle/audio clip(s) untouched',
  colorUndoHint: 'Episode grade changed',
  voiceEnhance: 'Voice enhance',
  voiceEnhanceHint: 'One-tap chain for narration / dialogue tracks: high-pass, denoise, de-ess, 3kHz lift and compression (fixed preset)',
  voiceEnhanceOff: 'Off',
  voiceEnhanceClean: 'Light',
  voiceEnhanceStrong: 'Strong',
  normalizeLoudness: 'Normalize loudness',
  transitionFade: 'Fade',
  transitionWipeleft: 'Wipe left',
  transitionCircleopen: 'Circle open',
  subtitlesBatch: 'Batch subtitles',
  subtitlesBatchPlaceholder: 'Paste a script — auto-split into timed subtitles',
  subtitlesApply: 'Lay subtitles',
  templateMarket: 'Template market',
  templateMarketEmpty: 'Pick a template to scaffold a workflow',
  templateDramaSeries: 'Drama series (single episode)',
  paneDiagnostics: 'Diagnostics',
  diagOutputs: 'Outputs',
  diagRenders: 'Renders',
  diagRenderP50: 'p50',
  diagRenderP90: 'p90',
  diagRenderFinished: 'finished',
  diagRenderFailed: 'failed',
  diagErrors: 'Recent errors',
  diagErrorsNone: 'No errors recorded',
  diagRefresh: 'Refresh',
  integrityCheck: 'Data integrity',
  integrityRun: 'Run check',
  integrityRunning: 'Checking…',
  integrityHealthy: 'No problems found',
  integritySummary: '{total} issue(s): {dangling} dangling · {orphans} orphaned',
  integrityHint: 'Read-only: reports broken links, never repairs them.',

  generateRefsPreviewHint: 'Click the thumbnail or the filename to preview it',
  createTabImage: 'Image',
  createTabVideo: 'Video',
  refPickerSearch: 'Search by name',
  refPickerAssets: 'Asset library',
  refPickerResources: 'Series resources',
  refPickerEmpty: 'No matching images yet',
  refPickerAdded: 'Added',
  videoFirstFrame: 'First frame',
  videoFirstFramePick: 'Choose first frame',
  modelDetails: 'Model details',
  defaultsFollow: 'Follow default',
  defaultSeriesName: 'First series',
  generateRefsFull: 'At most 8 reference images',

  generateElapsed: 'Generating in the background · retrieving · {sec}s',
  generateProgress: 'Generation and retrieval progress',

  videoLastFrame: 'Last frame image',
  videoReferenceVideo: 'Reference video',
  videoRealPerson: 'The reference video shows a real person',
  videoEditPending: 'Last frame / reference video will be sent with this request.',

  resourceLibraries: 'Libraries',
  resourceTabOther: 'More types',
  resourceFilterPlaceholder: 'Filter by name or note',

  clipSplit: 'Split at playhead',
  clipSplitOutsideHint: 'The playhead is outside this clip',
  clipInspectorEmpty: 'Add a clip to edit its parameters',
  clipInspectorFallback: 'Not selected · showing the first clip',

  templateQuickGroup: 'Quick start',
  templateFullGroup: 'Full pipeline',
  templateQuickImageHint: 'One line → a first-frame image (2 nodes)',
  templateQuickVideoHint: 'One line → first frame → a 5s video (3 nodes)',
  templateStoryboardHint: 'Brief → script → storyboard → first frame (4 nodes)',
  templateCoverHint: 'One line → a vertical cover image (2 nodes)',

  assetSelect: 'Select asset',
  assetSelectedCount: '{n} selected',
  bulkRemove: 'Delete selected',
  bulkReference: 'Reference selected',
  bulkClear: 'Clear selection',
  bulkRemoveDone: 'Deleted {n} assets',
  bulkRemoveSkipped: '{n} skipped',
  bulkForceRemove: 'Force delete selected',
  bulkReferenceDone: 'Referenced {n} into the generate form',
  bulkReferenceNone: 'No image assets in the selection',

  resourceRefsManage: 'Manage references',
  resourceRefsEditorTitle: 'References of {name}',
  resourceRefsAdd: 'Attach selected asset',
  resourceRefsRemove: 'Remove reference',
  resourceRefsClear: 'Clear references',
  resourceRefsFull: 'At most 6 references per resource',
  resourceRefsCount: '{n} references',
  resourceRefsDuplicate: 'Already attached to this resource',
  resourceAttachSelected: 'Attach the selected asset to this resource',
  resourceRefsNone: 'No reference image yet',

  // ---- B-9 fusion generation (G3, needs A-4 media/compose) ----

  // ---- 提示词带入（提取提示词页与分镜镜头共用） ----
  promptApplyDone: 'Loaded into the prompt box',
  healthSize: 'Size report',
  healthDupes: 'Duplicates',
  healthStats: 'Per-series',
  healthRun: 'Run report',
  healthRunning: 'Scanning…',
  healthEmptyHint: 'Run the report to see asset health.',
  healthSizeSummary: 'Total',
  healthMedian: 'median',
  healthUnused: 'unused',
  healthNoDupes: 'No duplicates found.',
  healthReclaimable: 'Reclaimable',
  healthSuggestedKeep: 'suggested keep',
  healthNoProjects: 'No series yet.',
  healthAssets: 'assets',
  healthReferenced: 'referenced',
  healthTimelines: 'timelines',
  regenerate: 'Regenerate',
  regenerateHint: 'Run this prompt again with the same model.',
  regenerateNoPrompt: 'This task has no prompt to regenerate from.',
  useAsReference: 'Use as reference',
  useAsRefHint: 'Put this output into the quick-generate reference slots.',
  addToTimeline: 'Add to timeline',
  addToTimelineHint: 'Append this clip to the current series timeline.',
  addToTimelineDone: 'Appended to the timeline.',
  noTimelinesHint: 'No timeline in this series yet.',
  segPreviewTitle: 'Segment preview',
  segPreviewEmpty: 'No video clips on the timeline yet.',
  segPlay: 'Play',
  segPause: 'Pause',
  segReplay: 'Replay',
  segTotal: 'total',
  segJump: 'Jump to segment',
  storyboardScriptPlaceholder: 'Paste or write the script here — one shot per sentence group…',
  storyboardPlanning: 'Breaking…',
  storyboardNeedsScript: 'The script is empty — at least one sentence is needed.',
  storyboardNeedsProject: 'Create or pick a series first.',
  storyboardPlanFailed: 'Storyboard planning failed',
  storyboardPlanDone: 'Planned {n} shots.',
  storyboardAddShot: 'Add shot',
  storyboardRemoveShot: 'Remove shot',
  storyboardImagePromptLabel: 'Shot prompt',
  storyboardEmptyPrompt: 'This shot has no shot prompt yet — write one first.',
  paneExports: 'Export history',
  panePublish: 'Publish',
  deskHeroReady: 'Ready to publish',
  deskHeroBlocked: '{n} blocker(s)',
  deskHeroAttention: '{n} item(s) to review',
  deskGroupPlatform: 'Platform & export spec',
  deskGroupCopy: 'Title, description & tags',
  deskGroupCover: 'Cover frame',
  deskGroupOutputs: 'Outputs & schedule',
  deskGroupTargets: 'Multi-platform targets',
  deskGroupDeliverables: 'Expected deliverables & platform fields',
  deskGotoVideoTrack: 'Go to video track',
  deskGotoPublishConfig: 'Go to publish setup',
  deskConfig: 'Publish setup',
  deskChecks: 'Pre-publish checks',
  deskExecute: 'Execution',
  deskRecords: 'Publish history',
  deskCoverAt: 'Cover frame (ms)',
  deskUsePlayhead: 'Use playhead',
  deskCoverCandidates: 'Candidate frames',
  deskCoverApproximate: 'Candidate frames are estimated from source media; the final cover is extracted from the rendered video.',
  deskCoverUnavailable: 'Candidate frames unavailable — enter a timestamp manually.',
  deskCoverCrop: 'Cover {ratio}; edges outside the safe area will be cropped.',
  deskExits: 'Outputs',
  deskExitLocal: 'Local video',
  deskExitPackage: 'Ready package',
  deskExitCloud: 'Cloud library',
  deskExitReview: 'Review link',
  deskPlannedAt: 'Planned time (local reminder)',
  deskTimingHint: 'Official timing window: {hint}',
  deskReadiness: 'Platform upload fields & specs',
  deskReadinessNote: 'No personal publishing API. Use one-click publish to upload and fill in the form, or open the studio and copy the text. Clicking publish requires "Allow assistant to click publish" plus the confirmation box.',
  deskCopy: 'Copy copy',
  deskCopyDone: 'Copy text written to clipboard',
  deskCopyFailed: 'Clipboard unavailable — copy the text from the ready package manually',
  deskOpenStudio: 'Open studio & copy copy',
  deskOpenStudioFailed: 'Could not open studio: {reason}',
  deskRun: 'Generate ready package',
  deskRunRemote: 'Start publishing',
  deskRunStarting: 'Generating…',
  deskRunProgressLabel: 'Generate ready package progress',
  deskRunFailed: 'Publish run failed',
  deskRunDone: 'Ready package generated; review it in the studio before publishing',
  deskRunDoneRemote: 'Publish steps finished; open the links or studio to finish publishing',
  deskRunPartial: 'Finished with failed steps — see details below',
  deskRenderFailed: 'Render failed',
  deskRecordSaveFailed: 'Could not save publish record; rendering continues',
  deskPackageMissing: 'Ready package written, but {n} referenced file(s) are missing',
  deskPackageFailed: 'Ready package creation failed',
  deskOpenFolder: 'Open folder',
  deskRemoveRecord: 'Delete record',
  deskCheckBlocked: 'Blocker',
  deskCheckLimit: 'Platform spec',
  deskCheckSuggestion: 'Suggestion',
  deskCheckReviewGate: 'Review note',
  deskChecksOk: 'All checks passed',
  deskStale: 'Timeline changed since this snapshot; rerunning uses the current version',
  deskEmptyRecords: 'No publish records yet',
  deskRefresh: 'Refresh',
  deskCopySuggestion: 'Use suggestion',
  deskSteps: 'Steps',
  deskStepPending: 'Pending',
  deskStepRunning: 'Running',
  deskStepBlocked: 'Blocked',
  deskStepSucceeded: 'Done',
  deskStepFailed: 'Failed',
  deskStepSkipped: 'Skipped',
  deskFieldFilled: 'Filled',
  deskFieldMissing: 'Missing',
  deskFieldToRender: 'To render',
  deskReuseExisting: 'Ready package already exists — reusing it; rerun to rebuild',
  deskReuseCloud: 'Already in the cloud library — reusing the existing entry',
  deskReuseReview: 'Review link already exists — reusing it',
  deskDedupeHit: 'This exact version was already published to this platform at {time}. Publish again anyway?',
  deskDismiss: 'Dismiss',
  deskCancel: 'Cancel',
  deskCancelDone: 'Render cancellation requested',
  deskCancelUploadNote: 'Submitted uploads cannot be interrupted; they will finish and be recorded',
  deskRerun: 'Rerun step',
  deskRerunOverwrite: 'Confirm overwrite & rerun',
  deskStepElapsed: '{n}s',
  deskStepRunningElapsed: 'Elapsed {n}s',
  deskStepNameRender: 'Render master',
  deskStepNamePackage: 'Ready package',
  deskStepNameReview: 'Review link',
  deskStepNameCloud: 'Cloud library',
  deskStepNameSlices: 'Ratio slices',
  deskFailureRender: 'Render',
  deskFailureFile: 'File',
  deskFailureNetwork: 'Network',
  deskFailureAuth: 'Sign-in',
  deskFailureCloudConflict: 'Cloud conflict',
  deskFailureReview: 'Review',
  deskFailureUnknown: 'Error',
  deskRecordSteps: 'Steps / rerun',
  deskOpenCloud: 'Open cloud library',
  deskCopyCloud: 'Copy cloud link',
  deskOpenReview: 'Open review',
  deskCopyReview: 'Copy review link',
  deskPlannedDue: 'Planned time reached (local reminder only, nothing is published automatically) — use one-click publish or publish manually in the studio',
  deskComplianceIgnore: 'Mark as false positive',
  deskComplianceNote: 'Local keyword check v{version}: hits are reminders only and can be marked as false positives; they never block publishing. Final review is up to the platform.',
  deskComplianceLexicon: 'View built-in word list & how to edit',
  deskComplianceLexiconEdit: 'Edit DEFAULT_COMPLIANCE_LEXICON in src/workbench/publish-desk.ts, bump COMPLIANCE_LEXICON_VERSION, then rebuild the plugin.',
  deskApproval: 'Pre-publish sign-off',
  deskApprovalNote: 'Local sign-off only: records reviewer, time and unresolved review comments on the publish record. It never blocks publishing or calls a server approval flow.',
  deskApprovalSummary: 'Signed off by {reviewer} at {time}; {pending} unresolved review comment(s)',
  deskApprovalAnonymous: 'Unnamed',
  deskApprovalReviewerPlaceholder: 'Reviewer name (optional)',
  deskApprovalNotePlaceholder: 'Sign-off note (optional)',
  deskApprovalSave: 'Record sign-off',
  deskApprovalNeedRecord: 'Generate a publish record first, then attach a sign-off',
  deskApprovalSaved: 'Sign-off recorded on the publish record',
  deskExportCsv: 'Export CSV',
  deskExportJson: 'Export JSON',
  deskPostCard: 'Post link, account & manual metrics',
  deskPostUrlPlaceholder: 'Platform post URL',
  deskPostAliasPlaceholder: 'Account alias (local label only)',
  deskMetricViews: 'Views',
  deskMetricLikes: 'Likes',
  deskMetricComments: 'Comments',
  deskPostNotePlaceholder: 'Post note (optional)',
  deskPostSave: 'Save ledger',
  deskPostSaved: 'Post link and metrics saved to the publish record',
  deskOpenPost: 'Open post',
  deskAssistNoService: 'No browser assistant service in this app (only affects chat-based Agent prefill; one-click publish uses the dedicated browser and is unaffected).',
  deskAssistNoProvider: 'No browser tool plugin detected (only affects chat-based Agent prefill; one-click publish uses the dedicated browser on port 9223 and is unaffected).',
  deskAssistReady: 'Browser tool provider detected: {provider} (for chat-based Agent prefill); one-click publish uses the dedicated browser on port 9223.',
  deskAssistRecheck: 'Recheck',
  deskAssistGuide: 'Install guide',
  deskAssistCopyGuide: 'Copy guide',
  deskAssistUsage: 'These options control one-click publishing: "Prefill only" stops before the publish button; clicking publish requires "Allow assistant to click publish" plus the confirmation box. Log in to each platform in the debugging browser first.',
  deskAssistModePrefill: 'Prefill only (default)',
  deskAssistModeAuto: 'Allow assistant to click publish',
  deskAssistAutoBlocked: 'Prefilled up to publishing — confirm to publish manually',
  deskOneClick: 'One-click publish',
  deskOneClickRunning: 'Publishing via dedicated browser...',
  deskOneClickDone: 'Published successfully',
  deskOneClickAwait: 'Stopped before publishing — check the page in the dedicated browser',
  deskOneClickFail: 'One-click publish failed',
  deskOneClickNeedAuth: 'To click publish for you, select "Allow assistant to click publish" and tick the confirmation box under Publish execution; "Prefill only" stops before the button',
  deskOneClickNeedPackage: 'Generate the ready package first, then click one-click publish',
  deskOneClickCdpOff: 'Dedicated browser CDP is offline — start Edge with --remote-debugging-port=9223 and log in',
  deskOneClickPostUrl: 'Post URL',
  deskOneClickStop: 'Stop publishing',
  deskOneClickStopping: 'Stopping — the publish button will not be clicked',
  deskOneClickStopped: 'One-click publish stopped before publishing',
  deskOneClickProgressLabel: 'One-click publish progress',
  deskOneClickStage: 'Stage: {stage}',
  deskOneClickPhasePrepare: 'Preparing upload copy',
  deskOneClickPhaseAttach: 'Connecting dedicated browser',
  deskOneClickPhasePage: 'Opening studio page',
  deskOneClickPhaseOpenUpload: 'Opening upload dialog',
  deskOneClickPhaseUpload: 'Uploading video',
  deskOneClickPhaseUploadVerify: 'Waiting for upload to finish',
  deskOneClickPhaseTitle: 'Filling title',
  deskOneClickPhaseDescription: 'Filling description',
  deskOneClickPhaseTags: 'Adding tags',
  deskOneClickPhaseDeclaration: 'Selecting creation statement',
  deskOneClickPhasePublish: 'Clicking publish',
  deskOneClickPhaseVerify: 'Verifying publish result',
  deskOneClickPhaseCancel: 'Stopping',
  deskOneClickLoginTip: 'Sign in to all target platforms in the browser before one-click publishing',
  deskClose: 'Close',
  deskAssistConfirmLabel: 'I understand: with this checked, one-click publish will click the publish button directly; I can stop it before submission',
  deskTabHint: 'Shares platform, export preset and draft with Timeline',
  deskBatchTargets: 'Multi-platform targets (master + overrides)',
  deskBatchEditTarget: 'Edit this platform override / master fallback',
  deskBatchRemoveTarget: 'Remove {name} from batch',
  deskBatchAddTarget: '+ Add target platform',
  deskBatchUseMaster: 'Use master copy & cover',
  deskBatchOverrideTitle: 'Platform-specific title',
  deskBatchOverrideDescription: 'Platform-specific description',
  deskBatchOverrideTags: 'Platform-specific hashtags',
  deskBatchResetMaster: 'Reset to master',
  deskBatchRun: 'Generate for {n} platforms',
  deskBatchCancel: 'Cancel remaining',
  deskBatchStatusPending: 'Queued',
  deskBatchStatusRunning: 'Running',
  deskBatchStatusSucceeded: 'Done',
  deskBatchStatusFailed: 'Failed',
  deskBatchStatusSkipped: 'Skipped',
  deskBatchNoTargets: 'No valid target platform selected',
  deskBatchBlocked: 'Blocked by publish checks',
  deskBatchAllSkipped: 'Every target platform is blocked; nothing was submitted',
  deskBatchDone: 'Multi-platform batch finished; check each platform row for details',
  deskBatchCancelled: 'Batch cancelled; submitted uploads may still finish',
  deskAutoRetryLabel: 'Auto-retry cloud upload and ready package creation on network errors (max 2 attempts)',
  deskAutoRetryNotice: 'Network hiccup, auto-retry {n}/2…',
  deskWorksRun: 'Batch ready packages for this project',
  deskWorksEmpty: 'No video clips — skipped',
  deskWorksNoPlatform: 'No publish platform selected in its draft — skipped',
  deskWorksNone: 'Nothing to batch: every timeline is empty or has no platform',
  deskWorksDone: 'Batch ready packages finished; check each timeline row for details',
  deskWorksFailed: 'Batch ready packages failed',
  exportsHint: 'Every export attempt, newest first. Failed ones keep their reason and can be retried. Click an output file name to locate it in your file manager.',
  exportsEmpty: 'No exports yet — render a timeline and it will show up here.',
  exportsFilterAll: 'All series',
  exportsNeedTimeline: 'Add clips on the Timeline first, then export',
  exportsFilterProject: 'Filter by series',
  exportsRefresh: 'Refresh',
  exportsOutput: 'Output',
  exportsElapsed: 'Elapsed',
  exportsError: 'Failure',
  exportsRetry: 'Retry export',
  exportsRetryDone: 'Retry started for {name}.',
  exportsRetryFailed: 'Retry failed',
  exportsPlay: 'Play',
  exportsReveal: 'Show in folder',
  exportsRevealFailed: 'Could not open the file manager: {reason}',
  exportsCount: '{n} records',
  exportsFailedNote: 'Export failed',
  exportsCancelledNote: 'Export cancelled',
  railExports: 'Export history',
  railHelp: 'Help',
  helpTitle: 'Help',
  helpModes: 'Modes',
  helpModeQuick: 'Quick create — generate images or videos right here, with reference images.',
  helpModeWorkflow: 'Workflow — chain script → storyboard → image → video → render on the canvas.',
  helpModeTimeline: 'Timeline — assemble clips, subtitles and audio, then export the film.',
  helpModeScript: 'Script generation — script → episode → segments → shots → images/videos → canvas.',
  helpContactTitle: 'Contact',
  helpContactOrg: 'Beijing Peiji Qizhi Technology Co., Ltd.',
  helpContactWechat: 'WeChat: i-hero — add me and I will invite you to the group',
  helpVersionTitle: 'Version',
  helpVersionUnknown: 'App not connected',
  helpUpdateCheck: 'Check for updates',
  helpUpdateChecking: 'Checking…',
  helpUpdateAvailable: 'New version available',
  helpUpdateNow: 'Update',
  helpUpdateHint: 'Update opens the Plugins page; refresh after it finishes',
  helpUpdateLatest: 'Up to date',
  helpUpdateFailed: 'Could not check for updates',
  helpUpdateManual: 'Open the Plugins page and update dsh-image-video there',
  updateChip: 'New version',
  helpClose: 'Close',
  // ---- B-3 融合生图参数化（姿态 / 镜头 / 风格 / 场景裁剪） ----
  fusionPoseLabel: 'Pose',
  fusionPoseNone: 'No pose (free)',
  poseStanding: 'Standing',
  poseSitting: 'Sitting',
  poseWalking: 'Walking',
  poseRunning: 'Running',
  poseFighting: 'Fighting',
  poseCasting: 'Casting',
  poseLookingUp: 'Looking up',
  poseBackView: 'Back view',
  fusionLensLabel: 'Camera',
  fusionLensNone: 'No camera (free)',
  lensWide: 'Wide shot',
  lensMedium: 'Medium shot',
  lensCloseup: 'Close-up',
  lensExtremeCloseup: 'Extreme close-up',
  lensHighAngle: 'High angle',
  lensLowAngle: 'Low angle',
  lensOverhead: 'Overhead',
  fusionStyleNotePlaceholder: 'e.g. cinematic lighting, soft palette…',
  fusionCropLabel: 'Crop scene',
  fusionCropX: 'X',
  fusionCropY: 'Y',
  fusionCropWidth: 'Width',
  fusionCropHeight: 'Height',
  fusionCropHint: 'Normalized 0–1 coordinates; the cropped scene replaces the original before the model sees it.',
  fusionCropInvalid: 'Invalid crop: keep within 0–1 and at least 5% on each side.',

  // ---- B-4 视频续写显式模式 ----
  videoContinuation: 'Continuation (extend)',
  videoContinuationHint: 'Keep shooting right after the reference video. A reference video is required; without one you get an error instead of a silent fallback.',
  videoContinuationNeedsRefVideo: 'Continuation needs a reference video — pick one first.',

  // ---- B-5 成片多比例切片 ----
  ratioSlicesTitle: 'Multi-ratio export',
  ratioSlicesHint: 'Export one film in several aspect ratios. Each ratio is encoded once — nothing is regenerated.',
  ratioSlicesRun: 'Export all ratios',
  ratioSlicesBusy: 'Exporting…',
  ratioSlicesNone: 'Pick at least one ratio.',
  ratioSlicesDone: 'Queued {n} ratio exports.',
  ratioSlicesFailed: 'Some ratio exports failed — see warnings.',
  ratioSlicesNeedsTimeline: 'Open a timeline first.',
  ratioPortrait9x16: 'Portrait 9:16',
  ratioSquare1x1: 'Square 1:1',
  ratioClassic4x3: 'Classic 4:3',

  // ---- B-6 模型能力卡 + 提示词风控 ----
  modelCardsTitle: 'Model capability cards',
  modelCardsHint: 'Pick a model by strength and supported features. A drift warning means the card no longer matches runtime.',
  modelCardsEmpty: 'No model cards available.',
  modelCardsLoadFailed: 'Failed to load model cards.',
  modelCardsDrift: 'Card drifted from runtime capabilities — verify before relying on it.',
  modelCardsProviderModels: 'Provider catalog (/v1/models)',
  modelCardKindsImage: 'Image',
  modelCardKindsVideo: 'Video',
  modelCardKindsText: 'Text',
  modelCardKindsAudio: 'Audio',
  modelCardKindsOther: 'Other',
  modelCardDuration: 'Duration',
  modelCardDurationCustom: 'Custom',
  modelCardDurationFixed: 'Fixed',
  modelCardRatios: 'Aspect ratios',
  modelCardPrice: 'Price',
  modelCardPriceOutput: 'Output / sec',
  modelCardPriceNoVideo: 'No video input',
  modelCardPriceWithVideo: 'With video input',
  modelCardPriceInput: 'Input / sec',
  modelCardCoefficient: 'Coefficient',
  modelCardOfficialPricing: 'Matches official pricing:',
  modelCardOfficialPricingLink: 'Official pricing',
  modelCardPricingItem: 'Item',
  modelCardPricingPrice: 'Price',
  modelCardPricingUnit: 'Unit',
  modelCardVerified: 'Verified',
  modelLiveAvailable: 'listed by provider',
  modelLiveMissing: 'not in provider catalog',
  modelLiveUnknown: 'cannot verify',
  modelLiveProbeOk: 'Checked provider model catalog',
  modelLiveProbeFailed: 'Model catalog check failed',
  defaultsOptionsMissing: 'The option list did not load — update or restart the plugin, then reopen.',
  defaultsOptionsLoading: 'Loading options…',

  modelCardUnverified: 'Unverified',
  modelCardUnregistered: 'Not registered',
  modelCardUnregisteredHint: 'Listed by the provider; capability details are not registered yet. Selecting it calls the model id directly.',
  modelFeatureOn: 'Supported',
  modelFeatureOff: 'Not supported',
  modelCardTextToVideo: 'Text → video',
  modelCardImageToVideo: 'Image → video',
  modelCardFirstLastFrame: 'First/last frame',
  modelCardMultiFrame: 'Multi-frame',
  modelCardMultiReferenceVideo: 'Multi-reference',
  modelCardReferenceVideo: 'Reference video',
  modelCardAudio: 'Audio',
  modelCardTextToImage: 'Text → image',
  modelCardImageToImage: 'Image → image',
  modelCardMultiReference: 'Multi-reference',
  modelCardTips: 'Prompt tips',

  // ---- B-7 资源分类 + 重绘计划 ----
  resourceFoldersTitle: 'Folders',
  resourceFolderAll: 'All',
  resourceFolderUncategorized: 'Uncategorized',
  resourceFolderNone: 'No folder',

  // ---- B-18 物料手动挑选 + 匹配回显 ----
  pipelineManualPick: 'Materials',
  exampleProject: 'Example series',
  exampleProjectDone: 'Example series created — try the Quick image template on the canvas.',
  // ---- B-20 分镜合并：文本模型拆解 / 文件导入 / 局部重拆 / 导出落库 ----
  pipelineTextModel: 'Script model',
  pipelineTextModelHint: 'Turns a one-line idea into a script and suggests the three counts; falls back to rules when the model fails.',
  pipelineTextModelMissing: 'No text model is available — this run uses built-in rules.',
  pipelineImportScript: 'Import local file',
  pipelineScriptChars: 'Full script: {chars} characters.',
  pipelineImportScriptHint: 'Pick one or more txt / md / docx / pdf scripts',
  pipelineImporting: 'Importing…',
  pipelineImportedLabel: 'Referenced files:',
  pipelineImportRemove: 'Remove',
  pipelineImportFailedShort: 'failed',
  pipelineImportDone: 'Imported {name}',
  pipelineImportFailed: 'Could not import the script file',
  pipelineSkill: 'Skill',
  pipelineSkillHint: 'Pick a skill as many times as you like — each pick adds a token to the script; delete the token to remove it',
  pipelineSkillMissing: 'No director skill available — prompts use the built-in rules.',
  planEpisodeUnit: 'eps',
  planSegmentUnit: 'segs',
  timelineClipDeleted: 'Clip deleted',
  timelineUndo: 'Undo',
  timelineCutSubtitle: 'Cut this line',
  timelineCutHint: 'Delete this subtitle\'s time range and close the gap on all tracks',
  timelineCutDone: 'Cut {ms}ms and closed the gap',
  timelineCutNothing: 'Nothing under this range — timeline unchanged',
  timelineRangeCut: 'Cut and closed the gap',
  tlAuxTools: 'More tools',
  segPreviewRole: 'Sequential preview · independent playback, does not move the playhead',
  clipInspectorAdvanced: 'More parameters',
  segmentAdvanced: 'Advanced',
  segmentShotUnit: 'shots',
  scriptSettings: 'Generation settings',
  episodeMore: 'More actions',
  episodeSyncConfirmTitle: 'Sync this episode to the canvas?',
  episodeSyncConfirmBody: 'The current workflow graph will be rebuilt. This can be undone.',
  episodeSyncUndo: 'Undo sync',
  episodeSyncDone: 'Workflow synced',
  // ---- First-run demo dataset ----
  demoBanner: 'Demo loaded — script, storyboards, canvas and timeline are all editable, generatable and exportable.',
  demoBannerMissing: 'Want the guided sample? Load a complete 30-second short-film project.',
  demoClear: 'Remove demo',
  demoReload: 'Load demo',
  demoLoaded: 'Demo loaded — script, storyboards, canvas and timeline are ready.',
  demoCleared: 'Demo removed. Your own projects were left untouched.',
  demoFailed: 'Demo could not be loaded',
  demoBannerDismiss: 'Hide this hint',
  demoBannerRestore: 'Show the demo hint again',
  helpDemoTitle: 'Demo data',
  pipelineGenerateCancel: 'Cancel',
  pipelineGenerateCancelled: 'Generation cancelled',
  shotViewCard: 'Cards',
  shotViewTable: 'Table',
  shotFieldShotSize: 'Shot size',
  shotFieldAngle: 'Camera angle',
  shotFieldLighting: 'Lighting',
  shotFieldDialogue: 'Dialogue',
  shotFieldSpeaker: 'Speaker',
  shotFieldSound: 'Sound',
  shotFieldCamera: 'Camera',
  shotFieldBlocking: 'Character blocking',
  shotFieldTrajectory: 'Character trajectory',
  shotBlockingPresets: 'Blocking phrases',
  shotAnglePresets: 'Angle phrases',
  shotLensPresets: 'Lens phrases',
  shotApplyFields: 'Apply to all shots',
  shotApplyFieldsHint: 'Copy this shot\'s shot size / angle / lighting / camera / blocking / trajectory to every shot in this segment (final prompts are recomputed).',
  shotFieldFinalPrompt: 'Final prompt',
  shotComposePrompt: 'Compose final prompt',
  shotComposeDone: 'Final prompt composed',
  shotFramesLabel: 'Per-second frames',
  shotFramesTextModel: 'Text model for per-second prompts',
  shotGenerateFrames: 'Generate per-second prompts',
  shotFramesHint: 'Prompts only: shots start with evenly split rules (no repeated text, no dropped content). For tighter per-second descriptions, click Generate Frame Prompts to regenerate with AI (needs a text model, consumes tokens). Images stay empty for you or the downstream workflow; hand-edited seconds are kept.',
  shotFramesEmpty: 'No per-second frames yet',
  shotFramesGenerated: 'Per-second prompts generated',
  shotFramesFailed: 'Failed to generate per-second prompts',
  shotCopyPrompt: 'Copy',
  shotCopyDone: 'Copied to clipboard',
  shotCopyFailed: 'Clipboard unavailable',
  shotTableActions: 'Actions',
  diagOutputFiles: '{n} files',
  diagOutputReferenced: '{n} referenced',
  diagRendersState: '{running} running · {queued} queued',
  ffmpegUnavailable: 'ffmpeg unavailable',
  healthScannedFiles: 'scanned {hashed} · skipped {skipped}',
  healthTopShare: 'top {top} of {total} · {percent}%',
  canvasIssueCount: '{n} issue(s)',
  canvasPlannedCount: '{n} note(s)',
  canvasIssuesMore: '{n} more — expand all',
  canvasIssuesCollapse: 'Collapse',
  canvasImportMapped: 'mapped {n} node type(s)',
  skillVisibilityOfficial: 'Public',
  skillVisibilityTeam: 'Team',
  skillVisibilityPrivate: 'Private',
  skillCloudWorkflowSummary: '{name}: {nodes} nodes / {edges} edges',
  assetKindImage: 'Image',
  assetKindVideo: 'Video',
  assetKindAudio: 'Audio',
  modelCardPerSec: ' (¥{price}/s)',
  removeImpactUnits: '{episodes} episodes / {shots} shots',
  reviewShareMeta: '{shots} shots · {notes} notes',
  reviewNotesRejectedMore: '… ({n} total)',
  workbenchLocaleCode: 'en',
}

/** Simplified Chinese copy. */
export const zh: Record<WorkbenchLocaleKey, string> = {
  // ---- B-3 融合生图参数化（姿态 / 镜头 / 风格 / 场景裁剪） ----
  fusionPoseLabel: '姿态',
  fusionPoseNone: '不指定（自由）',
  poseStanding: '站立',
  poseSitting: '坐姿',
  poseWalking: '行走',
  poseRunning: '奔跑',
  poseFighting: '打斗',
  poseCasting: '施法',
  poseLookingUp: '抬头',
  poseBackView: '背影',
  fusionLensLabel: '镜头',
  fusionLensNone: '不指定（自由）',
  lensWide: '全景',
  lensMedium: '中景',
  lensCloseup: '近景',
  lensExtremeCloseup: '特写',
  lensHighAngle: '俯拍',
  lensLowAngle: '仰拍',
  lensOverhead: '顶拍',
  fusionStyleNotePlaceholder: '例如：电影感光影、柔和色调…',
  fusionCropLabel: '场景裁剪',
  fusionCropX: 'X',
  fusionCropY: 'Y',
  fusionCropWidth: '宽',
  fusionCropHeight: '高',
  fusionCropHint: '归一化 0–1 坐标；裁剪后的场景图会替换原图送模型。',
  fusionCropInvalid: '裁剪无效：必须在 0–1 内，且每边至少保留 5%。',

  // ---- B-4 视频续写显式模式 ----
  videoContinuation: '续写（延续视频）',
  videoContinuationHint: '紧接参考视频往后拍。需要先选参考视频；没选时会直接提示，不会自动改成普通生成。',
  videoContinuationNeedsRefVideo: '续写需要参考视频——先选一条。',

  // ---- B-5 成片多比例切片 ----
  ratioSlicesTitle: '多比例导出',
  ratioSlicesHint: '一条成片按多种画幅各导出一次。各比例只编码一次——不重新生成。',
  ratioSlicesRun: '导出全部比例',
  ratioSlicesBusy: '导出中…',
  ratioSlicesNone: '至少选一个比例。',
  ratioSlicesDone: '已排队 {n} 个比例导出。',
  ratioSlicesFailed: '部分比例导出失败——看警告。',
  ratioSlicesNeedsTimeline: '先打开一条时间轴。',
  ratioPortrait9x16: '竖屏 9:16',
  ratioSquare1x1: '方形 1:1',
  ratioClassic4x3: '经典 4:3',

  // ---- B-6 模型能力卡 + 提示词风控 ----
  modelCardsTitle: '模型能力卡',
  modelCardsHint: '按优势与能力矩阵选模型。出现漂移提示说明卡片与运行时能力不一致，使用前请核对。',
  modelCardsEmpty: '暂无可用的模型卡。',
  modelCardsLoadFailed: '模型卡加载失败。',
  modelCardsDrift: '卡片与运行时能力漂移——依赖前请先核对。',
  modelCardsProviderModels: '服务商目录（/v1/models）',
  modelCardKindsImage: '图',
  modelCardKindsVideo: '视频',
  modelCardKindsText: '文本',
  modelCardKindsAudio: '语音',
  modelCardKindsOther: '其他',
  modelCardDuration: '时长',
  modelCardDurationCustom: '可自定义',
  modelCardDurationFixed: '固定',
  modelCardRatios: '支持画幅',
  modelCardPrice: '价格',
  modelCardPriceOutput: '输出/秒',
  modelCardPriceNoVideo: '输入不含视频',
  modelCardPriceWithVideo: '输入包含视频',
  modelCardPriceInput: '输入/秒',
  modelCardCoefficient: '系数',
  modelCardOfficialPricing: '和官方定价一致：',
  modelCardOfficialPricingLink: '官方价格',
  modelCardPricingItem: '计费项',
  modelCardPricingPrice: '价格',
  modelCardPricingUnit: '单位',
  modelCardVerified: '已校验',
  modelLiveAvailable: '服务商目录已列出',
  modelLiveMissing: '服务商目录里没有',
  modelLiveUnknown: '无法校验',
  modelLiveProbeOk: '已核对服务商模型目录',
  modelLiveProbeFailed: '模型目录校验失败',
  defaultsOptionsMissing: '没有拿到可选参数——请更新或重启插件后重新打开。',
  defaultsOptionsLoading: '正在读取可选项…',

  modelCardUnverified: '未校验',
  modelCardUnregistered: '能力未登记',
  modelCardUnregisteredHint: '该模型来自服务商目录，能力信息尚未登记；选择后按模型 id 直接调用。',
  modelFeatureOn: '支持',
  modelFeatureOff: '不支持',
  modelCardTextToVideo: '文生视频',
  modelCardImageToVideo: '图生视频',
  modelCardFirstLastFrame: '首尾帧',
  modelCardMultiFrame: '多帧',
  modelCardMultiReferenceVideo: '多图参考',
  modelCardReferenceVideo: '参考视频',
  modelCardAudio: '音频',
  modelCardTextToImage: '文生图',
  modelCardImageToImage: '图生图',
  modelCardMultiReference: '多图参考',
  modelCardTips: '提示词技巧',

  // ---- B-7 资源分类 + 重绘计划 ----
  resourceFoldersTitle: '分类',
  resourceFolderAll: '全部',
  resourceFolderUncategorized: '未分类',
  resourceFolderNone: '无分类',

  // ---- B-18 物料手动挑选 + 匹配回显 ----
  pipelineManualPick: '指定物料',

  tabTitle: 'Three Video 工作台',
  guideDescription: '图片与视频创作的剧集、媒体素材与生成任务。',
  sectionProject: '剧集',
  pipelineScriptLabel: '本集创意',
  seriesScriptLabel: '本剧剧本',
  pipelineScriptPlaceholder: '雨夜街头，林夏撑伞走来——粘贴整段剧本，或只写一句话创意，模型会补全成剧本。',
  pipelineShots: '分镜数',
  pipelineDuration: '每镜秒数',
  pipelinePlanEpisodes: '集数',
  pipelinePlanSegments: '每集段数',
  pipelinePlanShots: '每段分镜数',
  pipelineTargetSec: '单集目标时长（秒）',
  pipelineTargetSecHint: '按秒估算（未拍摄 / 未实测）：给了就按「时长 ÷ 每镜秒数」反推每段镜数，并要求全集合计镜头时长贴近目标（±10%）；留空由模型按剧情决定',
  pipelineAuto: '自动',
  pipelineAutoCountsHint: '自动：按剧本文字长度推算这三个数量（选了文本模型则由模型推荐），填好后仍可手动修改',
  pipelineSummaryCount: '（{value}）',
  pipelineGenerate: '生成剧本',
  pipelineBatchProgress: '第 {done}/{total} 集（失败 {failed}）',
  pipelineBatchFailure: '第 {no} 集失败：{error}',
  pipelineBatchReview: '校验：{failed} 集需人工复核',
  pipelineRetrySucceeded: '第 {no} 集已重新生成成功',
  pipelineRetryFailed: '第 {no} 集重新生成失败：{error}',
  pipelineAutoSplit: '已按剧情自动分成 {count} 集，正在逐集生成；想自己定集数，可把「第1集 / 第2集」各写成一行',
  pipelineGeneratingScript: '生成中…',
  pipelineGenerateNeedsSource: '请先在上面写剧本或一句话创意',
  pipelineNeedsProject: '先创建或选择一个剧集',
  pipelinePlanOpen: '一句话成片计划',
  pipelinePlanHint: '用一句话描述需求。生成计划不花钱，确认后才开始调用生成。',
  pipelinePlanRequest: '你的要求',
  pipelinePlanRequestPlaceholder: '例如：把这段剧本做成 30 秒竖屏成片',
  pipelinePlanCompose: '生成计划（不花钱）',
  pipelinePlanComposing: '编排中…',
  pipelinePlanRecognized: '识别到',
  pipelinePlanMode: '模式',
  pipelinePlanRatio: '比例',
  pipelinePlanShotsCount: '镜数',
  pipelinePlanDuration: '每镜秒数',
  pipelinePlanBudget: '预计调用 {n} 次（生图 {i} / 生视频 {v}）',
  pipelinePlanWarnings: '提醒',
  pipelinePlanConfirm: '确认并执行',
  pipelinePlanRunning: '执行中…',
  pipelinePlanDone: '已开始执行，可在下方运行记录看进度',
  pipelinePlanRuns: '运行记录',
  pipelinePlanRetry: '重试失败节点',
  pipelinePlanResumeExact: '只重跑失败节点',
  pipelinePlanDeliver: '铺时间轴并导出成片',
  pipelinePlanDelivering: '正在铺轨并导出…',
  pipelinePlanDeliverDone: '时间轴已保存，导出已开始',
  pipelinePlanDeliverNoOutput: '还没有成功的视频产物：先等运行跑完',
  pipelinePlanDeliverMissing: '有 {n} 镜没有产物，已跳过',
  pipelinePlanDelivered: '时间轴 {id} · {n} 段',
  pipelinePlanNoScript: '请先写剧本',
  voiceTitle: '配音（旁白）',
  voicePlan: '生成配音计划',
  voiceLines: '句',
  voiceChars: '字',
  voiceEstimate: '预计',
  voiceNotReady: '暂不可用',
  voiceVoice: '音色',
  voiceDefaultVoice: '默认音色',
  voiceDurationHint: '时长',
  dubLinesTitle: '逐行配音',
  dubLinesHint: '一个镜头一句台词。每句单独合成——某句失败只在这一行标注，不影响其他句。',
  dubLinesEmpty: '还没有镜头台词：先在分镜里填「对白/旁白」，再回到这里。',
  dubSilentShots: '无台词（已跳过）：{n} 镜',
  dubLineNoDialogue: '无台词',
  dubSpeakerVoice: '{name} 的音色',
  dubLinePending: '待合成',
  dubLineRunning: '合成中…',
  dubLineDone: '已合成',
  dubLineFailed: '失败',
  dubLineRetry: '重试',
  dubLineWarningLong: '估算比镜头长：这句会念到画面之外',
  dubLineWarningShort: '估算比镜头短很多：这一段会留白',
  dubAllSource: '全部合成',
  dubAllRunning: '合成中 {done}/{total}…',
  dubAllDone: '已合成 {done}/{total}',
  dubFailedCount: '{n} 句失败——在那一行点「重试」即可重来',
  dubRetryFailed: '重试失败句',
  dubToTimeline: '配音送入音频轨',
  dubToTimelineDone: '已向音频轨加入 {n} 段配音',
  dubToTimelineSkipped: '音频轨上已有的 {n} 段已跳过',
  dubOverflow: '配音比画面末尾长 {s}s：成片尾部会是黑场',
  dubNeedsTimeline: '先建时间轴（配音要铺到它的音频轨上）',
  dubNeedsShots: '这一集还没有镜头',
  dubPartialFailed: '已合成 {done}/{total} 句，其余失败；已完成的句子保留。',
  dubAutoplayHint: '点一句已合成的台词即可试听',
  voiceCloneTag: '复刻',
  voiceCloneTitle: '复刻音色',
  voiceCloneSampleLabel: '样本音频',
  voiceCloneSamplePlaceholder: 'outputs 下的路径，如 outputs/sample.wav',
  voiceCloneNameLabel: '音色名',
  voiceCloneNamePlaceholder: '如 MyVoice001',
  voiceCloneRun: '复刻音色',
  voiceCloning: '复刻中…',
  voiceCloneDone: '音色已复刻：{id}',
  voiceClonePickFile: '选择样本文件…',
  voiceCloneFilePicked: '已选：{name}',
  projectNone: '还没有剧集',
  projectSyncPaneTitle: '云端同步',
  projectSyncDesc: '只同步元数据，不等于备份；本地项目始终是唯一真源。',
  projectSyncNoProject: '先选一个剧集。',
  projectSyncSignedOut: '还没登录 threevideo 网站：本地编辑照常，同步已禁用。',
  projectSyncRefresh: '刷新',
  projectSyncUnlinked: '还没绑定：首次提交会自动创建云端项目。',
  projectSyncRemoteAhead: '云端有 v{revision}',
  projectSyncBase: '本机基线 v{revision}',
  projectSyncNoBase: '本机还没有基线',
  projectSyncPush: '提交到云端',
  projectSyncPushHint: '未登录或本地还没有可提交的剧集快照——登录后先选一个剧集，才能提交到云端。',
  projectSyncPull: '拉取为副本',
  projectSyncPushed: '已提交 v{revision}',
  projectSyncUpToDate: '本机与云端一致（v{revision}），无需重复提交',
  projectSyncRevisionSelected: '已选 v{revision}，「拉取为副本」将导入此版本',
  projectSyncPulled: '已拉取为「{name}」',
  projectSyncConflictTitle: '云端已被改过',
  projectSyncYours: '我的版本',
  projectSyncTheirs: '云端 v{revision}',
  projectSyncDiffToggle: '字段级差异（只读）',
  projectSyncDiffMissing: '本机没有基线，只能比条目计数。',
  projectSyncDiffTruncated: '差异太多，只显示前 {count} 条。',
  projectSyncDiffEmpty: '没有可见差异。',
  projectSyncOverride: '覆盖云端',
  projectSyncPullRedo: '拉取后重做',
  projectSyncSaveAs: '另存为新项目',
  projectSyncMissing: '本机缺 {count} 个素材文件',
  projectSyncMissingHint: '媒体文件不随云端同步；用作者的项目包补回本机。',
  projectSyncPackageDir: '项目包目录',
  projectSyncInspect: '预检',
  projectSyncImportPackage: '导入为新项目',
  projectSyncPackageDone: '已导入「{name}」，还缺 {missing} 个文件。',
  projectSyncRevisions: '最近版本',
  projectSyncRevisionsEmpty: '还没有提交过。',
  projectSyncError: '同步失败',
  projectSyncErrorLine: '{title}：{detail}',
  projectSyncErrNetwork: '网络连接失败，请检查网络后重试。',
  projectSyncErrConflict: '云端已有更新版本，请在冲突面板里选择处理方式。',
  projectSyncErrTooLarge: '提交内容超过服务端大小上限，请拆分剧集或精简素材引用。',
  projectSyncErrForbidden: '当前角色没有权限：只有项目所有者或编辑能提交和管理成员。',
  projectSyncErrUserNotFound: '找不到该邮箱对应的账号，请对方先注册。',
  projectSyncErrProjectNotFound: '云端项目不存在，或你已没有访问权限。',
  projectSyncErrMissingField: '提交内容缺少必填字段，或字段格式不对。',
  projectSyncErrInvalidField: '提交内容里有字段不合法。',
  projectSyncErrInternal: '云端服务内部出错，请稍后再试。',
  projectSyncClose: '关闭',
  projectSyncColField: '字段',
  projectSyncColYours: '我的',
  projectSyncColTheirs: '云端',
  projectSyncCounts: '{assets} 素材 · {timelines} 时间轴 · {workflows} 工作流',
  projectSyncBusy: '处理中…',
  projectMediaTitle: '云端成片',
  projectMediaDesc: '只传成片，素材仍只在本机；网页端只读。',
  projectMediaNeedLink: '先提交一次云端项目，才能上传成片。',
  projectMediaEmpty: 'outputs 里还没有视频，先导出一部。',
  projectMediaUnplayable: '{count} 个 mkv 成片不能上传：网页播放器放不了 matroska，请导出 mp4。',
  projectMediaUpload: '上传',
  projectMediaUploading: '上传中…',
  projectMediaUploaded: '已上传「{name}」',
  projectMediaDuplicate: '云端已有相同成片，跳过上传',
  projectMediaCloud: '云端已有 {count} 个成片',
  projectMediaNone: '云端还没有成片。',
  projectMediaOpen: '在网页看',
  projectMediaCopy: '复制链接',
  projectMediaCopied: '链接已复制',
  projectMediaDelete: '删除',
  projectMediaDeleted: '已删除 {name}',
  projectMediaErrQuota: '云端成片空间已用满（账号级额度）：先删掉旧成片，或导出 720p 代理再传。',
  projectMediaErrTooLarge: '成片超过单文件上限：请导出 720p 代理，或裁短再传。',
  projectMediaErrBadName: '网页播放器放不了这个格式：只收 mp4 / mov / webm / m4v。',
  projectMediaErrNotUploaded: '文件没传到对象存储（可能网络中断）：请重试。',
  projectMediaErrStorageUnavailable: '对象存储暂时不可用：稍后再试。',
  projectMediaErrorLine: '{title}：{detail}',
  projectMediaErrNotFound: '找不到这条成片（可能已在网页端删掉，或项目已被移除）。',
  projectMediaErrForbidden: '没有权限：只有项目所有者或编辑能删成片。',
  saveSaved: '已保存',
  saveSaving: '保存中…',
  saveDirty: '有未保存改动',
  saveFailed: '保存失败',
  modeQuick: '快速创作',
  modeScript: '剧本生成',
  scriptTabRoles: '角色',
  scriptTabScenes: '场景',
  scriptTabCostumes: '服装',
  scriptTabProps: '道具',
  scriptTabSplit: '剧本分镜',
  scriptTabExtract: '素材提取',
  scriptTabVoice: '音色',
  scriptTabMotion: '轨迹',
  extractKindLabel: '提取什么',
  extractCostumeTitle: '服装提取',
  extractCostumeDesc: '从当前剧本提取所有服装服饰，每条记录款式、颜色、穿着者与配件，可直接用作服装设定图输入。',
  extractCandidates: '提取候选',
  voicePanelTitle: '音色提取',
  voicePanelDesc: '把有台词的角色配成可复用的音色：参考音频、预设音色、语速、音调与情绪，参考 ComfyUI 的零样本克隆节点。',
  voiceExtractPromptLabel: '音色提取提示词',
  voiceExtractPromptPlaceholder: '补充要求，例如只要有台词的角色。输出必须保持为 JSON 数组。',
  voiceExtractRun: '提取音色',
  voiceCardsTitle: '音色卡',
  voiceCardsDesc: '一个说话人一张卡：预设或复刻音色、语速、音调与情绪；可存进资源库并就地试听。',
  voiceCardsEmpty: '先提取音色或手动添加一张卡，再配置说话人。',
  voiceCardAdd: '添加音色',
  voiceCardUntitled: '未命名音色',
  voiceCardName: '说话人 / 音色名称',
  voiceCardPrompt: '音色描述',
  voiceCardPromptPlaceholder: '这个说话人的性别、年龄、声线、语速与情绪基调。',
  voiceCardVoice: '预设音色',
  voiceCardDefaultVoice: '默认 / 未设置',
  voiceCardSpeed: '语速',
  voiceCardPitch: '音调',
  voiceCardEmotion: '情绪',
  voiceCardEmotionPlaceholder: '如 平静 / 兴奋 / 旁白',
  voiceEmotionCalm: '平静',
  voiceEmotionExcited: '兴奋',
  voiceEmotionSad: '悲伤',
  voiceEmotionAngry: '愤怒',
  voiceEmotionGentle: '温柔',
  voiceEmotionTense: '紧张',
  voiceEmotionNarration: '旁白',
  voiceCardRefAudio: '参考音频',
  voiceCardRefAudioPlaceholder: 'outputs 下的路径，如 outputs/voice-ref.wav',
  voiceCardRefPick: '选择文件',
  voiceCardPreviewLabel: '最近一次合成',
  voiceCardRegister: '存入素材库',
  voiceCardRegistering: '存入中…',
  voiceCardRegistered: '已存入素材库',
  voiceCardRegisterNeedsProject: '先选一个剧集——素材是挂在剧集下的',
  voiceCardSave: '存入资源库',
  voiceCardSaved: '音色已保存：{name}',
  voiceCardSynthesize: '试听合成',
  voiceCardSynthesizing: '合成中…',
  voiceCardSynthesized: '合成完成',
  motionPanelTitle: '轨迹提取',
  motionPanelDesc: '从剧本规划运镜：选预设一键生成关键帧，也能逐帧改时间、位置与缩放，并编译成可读的运镜提示词。',
  motionExtractPromptLabel: '轨迹提取提示词',
  motionExtractPromptPlaceholder: '补充要求，例如每个有运动的镜头一条。输出必须保持为 JSON 数组。',
  motionExtractRun: '提取轨迹',
  motionCardsTitle: '轨迹卡',
  motionCardsDesc: '一条运镜一张卡，存为带关键帧的轨迹资源。',
  motionCardsEmpty: '先提取轨迹或手动添加一条，再套用运镜预设。',
  motionCardAdd: '添加轨迹',
  motionCardUntitled: '未命名轨迹',
  motionCardName: '轨迹名称',
  motionCardPreset: '运镜预设',
  motionCardNote: '运镜说明',
  motionCardNotePlaceholder: '这条轨迹的镜头运动、主体位置变化与时长。',
  motionCardSave: '存入资源库',
  motionCardSaved: '轨迹已保存：{name}',
  motionPresetPush: '推进',
  motionPresetPull: '拉远',
  motionPresetPanLeft: '左移',
  motionPresetPanRight: '右移',
  motionPresetTiltUp: '上摇',
  motionPresetTiltDown: '下摇',
  motionPresetOrbit: '环绕',
  motionPresetHold: '固定',
  motionPresetCustom: '自定义',
  motionFramesTitle: '关键帧',
  motionFrameAdd: '加一帧',
  motionFramesEmpty: '还没有关键帧——加一帧或套用预设。',
  motionFrameTime: '时间（毫秒）',
  motionFrameScale: '缩放',
  motionCompiledPrompt: '编译后的运镜提示词',
  extractRoleTitle: '角色提取',
  extractRoleDesc: '从当前集剧本里挑出所有角色；每条都可以加入资源库、加入本集提示词库，下面还能逐个生成角色图与角色提示词。',
  extractSceneTitle: '场景提取',
  extractSceneDesc: '从剧本里挑出所有地点与场景；说明带时间、光线与陈设，可直接用于出图提示词。',
  extractPropTitle: '道具·服装提取',
  extractPropDesc: '从剧本里挑出所有道具与服装；服装会写明穿着者。',
  extractRun: '从剧本提取',
  extractRunning: '提取中…',
  extractSource: '来源：当前集剧本',
  extractSourceWithFiles: '来源：当前集剧本 + 导入文件原文',
  extractNeedsScript: '当前集还没有剧本——先到「剧本分镜」写好剧本。',
  extractNeedsModel: '先选一个文本模型，再提取。',
  extractNeedsProject: '先建一个剧集再提取。',
  extractEmpty: '还没有候选——先点「从剧本提取」，再挑要入库的条目。',
  extractAdd: '加入资源库',
  extractAdded: '已加入资源库：{name}',
  extractExisting: '已在资源库',
  extractAddLibrary: '加入本集提示词库',
  extractAddBoth: '加入资源库与本集提示词',
  extractAddedLibrary: '已加入本集提示词库：{name}',
  scriptSharedInputTitle: '共享剧本输入',
  scriptSharedInputDesc: '四个分区共用这一份本剧剧本与导入文件，按项目保存，切换剧集不变。',
  extractModelLabel: '提取文本模型',
  extractPromptLabel: '角色提取提示词',
  extractPromptPlaceholder: '补充提取要求，例如：只提取有台词的人物；输出仍按 JSON 数组。',
  roleCardsTitle: '角色列表',
  roleCardsEmpty: '先提取角色，再为每个角色生成定妆照。',
  roleCardDefault: '默认值',
  roleCardSetupTitle: '人设卡（动机与信息差）',
  roleFieldIdentity: '身份',
  roleFieldGoal: '目标',
  roleFieldSecret: '秘密',
  roleFieldRelation: '关系',
  roleFieldTwist: '反转身份',
  roleCardSetupSaved: '角色「{name}」的人设卡已保存。',
  roleCardApplyDefault: '应用默认值',
  roleCardGenerating: '生成中…',
  roleCardPreview: '查看角色图',
  roleCardGenerated: '角色「{name}」已生成并入库。',
  roleCardNeedsProject: '先选择剧集与本集，再生成角色图。',
  rolePrimaryView: '主参考图',
  autoLinkSuggestions: '建议引用',
  autoLinkNoReference: '无参考图',
  autoLinkAmbiguous: '同名，请确认',
  autoLinkInsert: '插入引用',
  autoLinkViaName: '名称',
  autoLinkViaAlias: '别名',
  autoLinkViaFolder: '标签',
  roleCardGenerateImage: '生成角色图',
  roleCardGeneratePrompt: '生成角色提示词',
  roleCardPromptGenerating: '生成提示词中…',
  roleCardPromptSaved: '提示词已生成并保存：{name}',
  roleCardPromptAutoSaved: '提示词自动保存到本集：{name}',
  roleCardPromptSaveFailed: '提示词已生成，但保存失败',
  roleCardPromptAddLibrary: '提示词加入本集',
  roleCardPromptAddLibrarySaved: '已加入本集提示词库：{name}',
  roleCardImportLibrary: '从本集提示词库取用',
  roleCardImportLibraryHint: '把本集已存的提示词填进这张卡的默认值，再按需改写。',
  modulePipeline: '剧本 → 分镜',
  modulePipelineDesc: '剧本 → 集 → 分段 → 分镜；每一级都能在下面继续增删、修改。',
  moduleEpisode: '本集工作区',
  moduleEpisodeDesc: '选一集编辑剧本、分段、分镜、生图生视频与工作流；每一集的内容独立归属。',
  scriptStepPlan: '剧本流程',
  scriptStepScript: '写剧本',
  scriptStepSplit: '分段',
  scriptStepStoryboard: '生成分镜',
  scriptStepNow: '下一步',
  scriptStepDone: '已完成',
  scriptStepJump: '跳到这一步',
  scriptStepHintScript: '先写好或粘贴全文，再点「生成剧本」。',
  scriptStepHintSplit: '点「开始分段」把剧本拆成段，每段对应一组镜头。',
  scriptStepHintStoryboard: '逐段点「规划分镜」，再批量生图、生视频。',
  scriptStepAllDone: '三步都已完成：分镜可同步到工作流，素材可加入时间轴。',
  scriptTextModel: '文本模型',
  scriptTextModelEmpty: '未选择',
  scriptDirectorSkill: '选择分段技能',
  scriptSplit: '开始分段',
  scriptSplitting: '分段中…',
  scriptSplitHint: '用默认规则或所选文本模型把剧本拆成分段',
  episodeScriptJump: '跳到分段',
  episodeScriptAll: '全部内容',
  scriptSplitNeedsModel: '当前没有可用的文本模型，无法用模型分段。',
  scriptSplitNeedsScript: '先写一段剧本再自动拆段。',
  scriptSplitDone: '已生成 {n} 个分段',
  scriptSplitFailed: '自动拆段失败',
  scriptSegmentCount: '分几段',
  scriptSegmentCountHint: '留空为自动；填数字则本次重建严格按该段数拆（1–{max}）',
  scriptSplitCountInvalid: '段数需为 1–{max} 的整数',
  scriptModelsFailed: '读取文本模型目录失败',
  loginThreeView: '登录三视',
  welcomeUser: '欢迎您！{name}',
  moduleQuick: '一句话出一镜',
  moduleQuickDesc: '写一句提示词，出一张图或一段视频。',
  moduleCollapse: '收起',
  moduleExpand: '展开',
  templateQuickImage: '快速出图',
  templateQuickVideo: '快速出片',
  templateStoryboard: '图文分镜',
  templateCover: '封面图',
  templateProductionLine: '生产线',

  resourceReference: '参考图（定妆照）',
  resourceUseSelected: '用选中素材',
  resourceFilterEmpty: '没有匹配的资源——清空筛选看看全部。',
  resourceUseSelectedHint: '先在右侧「素材」里点一张图',
  resourceEdit: '编辑名称与备注',
  resourceEditSave: '保存',
  resourceNoteHint: '备注就是重绘计划用的「外观描述」',
  resourceRefPreview: '在预览里看这张参考图',
  resourceFirstRefHint: '第一张参考图是长期沿用的定妆照',

  resourceClear: '清除',

  importFiles: '导入文件…',
  importDone: '已导入',
  importUnsupported: '这里拿不到文件路径——批量导入需在桌面应用里使用。',
  importNoProject: '请先选择一个剧集，再导入文件。',
  importSkippedDetail: '跳过 {count} 个：{detail}',

  generateReferenceNone: '可以为空',
  generateUseSelected: '用选中素材',
  generateClearReference: '清除参考',
  referenceAsset: '引用到提示词',
  refZoom: '放大查看',

  generateHeading: '直接生成',
  generatePromptLabel: '提示词',
  generatePromptPlaceholder: '描述你想要的画面…',
  generateBlockRewriting: '正在按技能改写提示词，改完会自动解锁。',
  generateBlockNoEpisode: '先选一个剧集。',
  generateBlockNoPrompt: '先写提示词。',
  generateImage: '生成图片',
  generateVideo: '生成视频',
  generating: '生成中…',
  generateCancel: '取消生成',
  generateCancelling: '取消中…',
  generateCancelled: '已取消生成',
  generateCannotCancel: '这次生成已无法取消（需要等当前请求结束）',
  generateDone: '已获取生成结果，并登记为剧集素材',
  generateFailed: '生成失败',
  generateRetrievalFailed: '获取结果失败',
  generateNeedsProject: '先在顶部选一个剧集，生成结果才好归档。',

  modeWorkflow: '专业工作流',
  modeTimeline: '时间轴精剪',
  paneAssets: '素材',
  paneResources: '创作资源',
  paneResourcesNamed: '{series}资源',
  panePreview: '预览',
  paneTasks: '任务',
  backgroundJobsSection: '后台任务',
  backgroundActive: '后台任务（{n}）',
  backgroundActiveHint: '点击展开任务区',
  paneHealth: '素材库体检',
  healthChecking: '正在连接应用…',
  healthFailed: '应用未就绪',
  panePlanned: '暂不可运行——排在后续阶段',
  newProject: '新建剧集',
  createNeedsName: '先填一个剧集名称，才能创建。',
  projectNamePlaceholder: '剧集名称',
  create: '创建',
  remove: '删除',
  confirmRemove: '确认删除',
  refresh: '刷新',
  refreshAssetsDone: '已刷新 · 登记 {created} · 整理重复记录 {removed}',
  noOutputs: 'outputs 目录里还没有产物',
  noAssets: '这个剧集还没有素材',
  previewEmpty: '选中素材后可在此预览',
  previewExpand: '放大预览',
  previewShrink: '还原预览',
  previewPlay: '在预览里播放视频',
  refPreview: '在预览区查看',
  busy: '处理中…',
  failed: '操作失败',
  hostRpcNotReady: '插件还没加载。请完全退出 DSH 后重新打开（只关窗口不够）。',
  noTasks: '还没有任务记录',
  registerAsAsset: '登记为素材',
  statusQueued: '排队中',
  statusRunning: '运行中',
  statusSucceeded: '成功',
  statusFailed: '失败',
  statusCancelled: '已取消',
  cancelTask: '取消任务',
  retryTask: '重试',
  retryTaskUnavailable: '该任务无法重试（原始载荷未保留）',
  errBackgroundJobCancelled: '后台任务已取消',
  errBackgroundJobMissing: '后台任务不存在（可能已被清理）',
  errBackgroundJobFailed: '后台任务失败',
  errMediaTaskCancelled: '生成已取消',
  errMediaTaskMissing: '生成任务已不存在',
  errMediaTaskFailed: '生成失败',
  pipelineJobMissing: '任务不存在',
  pipelineRefreshFailedNotice: '界面刷新失败（数据已保存，切项目或重开可见）',
  pipelineBatchDonePartial: '已生成 {done} 集，失败 {failed} 集，尚有 {unfinished} 集进行中',
  pipelineBatchDoneSummary: '批量完成：成功 {done} 集，失败 {failed} 集',
  pipelineRefsNotLinked: '引用未自动补（可手动选）',
  pipelineRefsLinked: '引用已补 {n} 镜',
  pipelineRefsNoNeed: '引用无需补',
  pipelineEnrichFailed: '资产自动富化失败：{cause}；引用未自动补，可在镜头里手动选',
  cloudExportNeedSync: '当前项目尚未同步到云端，先在「云端同步」面板提交',
  cloudExportNotSignedIn: '尚未登录，云端成片库出口不可用',
  cloudExportListFailed: '云端项目列表读取失败，云端成片库出口暂不可用',
  cloudExportNoVideo: '主成片尚未生成，先重跑渲染步',
  reviewLinkNeedSignIn: '尚未登录，无法生成审片链接',
  reviewShareLimitReached: '审片链接已达 10 条上限',
  reviewRenderTimeout: '等待审片包渲染超时',
  roleCardNoImagePath: '生成结果里没有图片路径',
  roleCardRefPathPlaceholder: '/outputs/... 或从右侧素材拖入',
  framesNoneGenerated: '没有生成逐秒帧',
  cloudRevisionLoadFailed: '读取该历史版本失败',
  timelineDefaultName: '{name} 成片',
  workflowDefaultName: '{name} 工作流',
  workflowEpisodeDefaultName: '{name} · 本集工作流',
  publishExitsNeedSignIn: '尚未登录：云端成片库 / 审片链接出口暂不可用',
  workflowInvalidJson: '不是合法的 JSON 文件',
  workflowMustBeObject: '工作流文件必须是 JSON 对象',
  workflowUnsupportedVersion: '不支持的工作流文件版本：{version}',
  workflowNeedsNodesEdges: '工作流文件需要 nodes 与 edges 数组',
  pipelineFallbackShot: '镜头 {n}',
  pipelineDeliverName: '{name} · 成片',
  voiceLongTaskTimeout: '长句异步合成超时（task {taskId}）：稍后用同一 task_id 查询，不要重新提交',
  voiceTaskStatus: '语音任务状态：{status}',
  voiceSampleReadFailed: '读取样本文件失败',
  draftImportInterrupted: '导入中断，请重新导入',
  skillPackDefaultName: '技能包',
  hostErrNotSignedInCloudSkills: '还没登录 threevideo 网站：先登录再拉取云端技能库',
  hostErrNotSignedInCloudSync: '还没登录 threevideo 网站：先登录再同步云端项目',
  hostErrNotSignedInReview: '还没登录 threevideo 网站账号：审片要上传到主站，先在「登录」里登一次再上传',
  hostErrNoTextModelService: '当前宿主未提供文本模型服务',
  hostErrNoTextModelSplit: '当前宿主未提供文本模型服务，无法自动拆段',
  hostErrSelectTextModel: '请先选择一个文本模型',
  hostErrScriptOrBriefRequired: '请先写剧本，或写一句创意',
  hostErrGatewayCredentialsUnavailable: '网关文本凭证不可用',
  hostErrNoTextModelForSkill: '当前没有可用的文本模型，无法按技能改写提示词',
  hostErrConfigureTextModelStoryboard: '请先配置文本模型，再生成分镜表',
  hostErrSelectTextModelRewrite: '请选择文本模型后再生成提示词',
  hostErrNoModelForReverse: '深度逆向需要可用的文本模型：请先选择文本模型，或配置一个可用的文本模型服务',
  hostErrSelectTextModelExtract: '请选择文本模型后再提取',
  hostErrSelectTextModelAuto: '请选择文本模型后再自动生成角色 / 场景 / 道具',
  hostErrSelectTextModelRefine: '局部重拆需要选择一个文本模型',
  hostErrNoTextModelRefine: '当前宿主未提供文本模型服务，无法局部重拆',
  hostErrConfigureTextModelFrames: '请先配置文本模型，再生成逐秒关键帧',
  hostErrScriptOrBriefForPlan: '请先写剧本，或写一句创意让模型生成剧本',
  hostErrEpisodeSaveFailed: '本集落库失败',
  hostErrModelNoEpisodePlan: '模型没有返回可用的分段分镜',
  hostErrTaskNotFound: '任务不存在',
  hostErrTaskCancelled: '任务已取消',
  hostErrModelNoStoryboard: '模型没有给出可用的分镜',
  hostErrModelNoShots: '模型拆解没有产出分镜',
  hostErrModelNoShot: '模型没有给出可用的镜头',
  hostErrLocalReplanNeedsStoryboard: '局部重拆需要先有分镜表',
  hostErrReviewNoProxyPath: '渲染任务没有产物路径：先重新导出审片包',
  hostErrReviewNeedsVideo: '这条时间轴还没有画面片段，审片包无从生成：先铺画面再导出',
  hostErrRenderNotReviewPackage: '这条渲染不是审片包：先点「审片包」导出，再上传',
  hostErrReviewNoFinishedPackage: '还没有导出完成的审片包：先点「审片包」导出，好了再上传',
  hostErrReviewNotesInvalidJson: '评论文件不是合法 JSON',
  hostErrImportInvalidJson: '导入失败：文件不是合法的 JSON',
  hostErrNoSubtitleTrack: '这条时间轴没有字幕轨（或指定的轨不是字幕轨）',
  hostErrSrtNoCues: 'SRT 里没有解析出任何字幕：检查时间码格式（如 00:00:01,000 --> 00:00:02,500）',
  hostErrNoStableBeat: '没听出稳定的节拍：换一段鼓点更清晰的 BGM 再试',
  hostErrCloudMediaOutputScope: '只能上传 outputs 目录里的成片',
  hostErrBackgroundSchedulerMissing: '当前宿主未装配后台任务调度器',
  hostErrGenerationCancelled: '生成已取消',
  hostErrGenerationNoOutput: '生成工具没有返回产物路径',
  hostErrGenerationAdapterMissing: '生成能力未装配：此宿主没有注入图片生成适配器',
  hostErrCropNeedsReference: 'cropScene 需要至少一张场景/参考图：先给选中的场景资源挂参考图',
  hostErrSkillSubmitNeedsTeam: '投稿需要先选一个团队',
  hostErrSkillSubmitEmpty: '这份包里没有可投稿的条目',
  hostErrSkillReviewDecision: '审核决定只能是 approve 或 reject',
  hostErrScriptImportDocxEmpty: '这个 docx 里没有可读的正文（可能已加密或不是 Word 文档）',
  hostErrScriptImportPdfNoText: '这份 PDF 提取不到可读文字（可能是扫描件或使用了嵌入字体编码）：请改用 Word / txt，或先做文字识别',
  hostErrScriptImportNoText: '文件里没有可读的文字',
  defaultsEditHint: '选「未设置」= 跟随设置',
  defaultsStripHint: '生成时自动套用',
  defaultsGroupMode: '媒体类型',
  defaultsGroupImage: '图像',
  defaultsGroupVideo: '视频',
  defaultsGroupText: '文本',
  defaultsGroupWatermark: '水印',
  watermarkEnabled: '启用加水印',
  watermarkText: '水印名称',
  watermarkTextHint: '填写要显示的水印名称（最多 40 字）；启用并保存后，之后生成的图片和视频都会加上这个水印；留空不加水印。',
  watermarkTextPlaceholder: '例如：三视AI制片厂',
  watermarkNameRequired: '启用加水印前请先填写水印名称',
  watermarkOn: '开',
  watermarkOff: '关',
  defaultWatermarkEnabled: '水印',
  defaultWatermarkText: '水印文字',
  defaultsTextModelHint: '选择后立即生效，保存默认值无需包含此项。',
  defaultTextModel: '文本模型',
  optModeText: '文本',
  optModeImage: '图片',
  optModeVideo: '视频',
  optStylePhoto: '摄影',
  optStyleIllustration: '插画',
  optStyle3d: '3D 渲染',
  optStyleAnime: '动漫',
  optStyleInk: '水墨',
  defaultsSaved: '默认值已保存',
  defaultsCancel: '取消',
  defaultsSave: '保存默认值',
  defaultsEdit: '设置',
  defaultsSourceOverride: '已覆盖',
  resourceUseUnit: '次产物',
  resourceUsedBy: '被用到',
  resourceDetails: '详情',
  resourceHideDetails: '收起',
  resourceCreateHint: '只填名称就能先建起来，定妆照可以稍后补',

  resourceUnused: '还没被任何产物用过',
  statusImportedIdle: '已导入（未运行）',
  resourceMotionTrack: '轨迹',
  paramTrack: '轨迹资源',
  forceRemove: '仍要删除',
  hostHintRemote: '预览需要本机访问：/outputs 只在回环地址提供。请改用 http://127.0.0.1:… 打开本应用。',
  none: '未设置',
  defaultMediaMode: '输入模式',
  defaultVideoDuration: '视频时长',
  defaultVideoAspectRatio: '视频比例',
  defaultVideoProvider: '视频服务商',
  defaultImageStyle: '图片风格',
  defaultImageSize: '图片尺寸',
  defaultImageProvider: '图片服务商',
  defaultImageModel: '图片模型',
  defaultVideoModel: '视频模型',
  defaultVideoResolution: '分辨率',
  defaultImageResolution: '分辨率',
  defaultsTitle: '当前生效参数',
  exportResult: '产物',
  exportFailed: '导出失败',
  exportDone: '导出完成',
  exportRunning: '导出中',
  exportCancel: '取消导出',
  exportStart: '导出成片',
  exportSpecHint: '成片的实际尺寸与帧率；改上面的参数会立刻更新',
  ffmpegRecheck: '重新检查 ffmpeg',
  ffmpegOk: 'ffmpeg',
  stylePosition: '位置',
  stylePositionTop: '顶部',
  stylePositionMiddle: '居中',
  stylePositionBottom: '底部',
  stylePositionBottomSafe: '底部安全区（竖屏）',
  styleColor: '颜色',
  styleFontSize: '字号',
  playhead: '播放头',
  previewNote: '顺序预览：按播放头取当前片段，不做转码；导出（T5-5）可能有一两帧差异。',
  previewIdle: '这个时间点没有画面',
  burnSubtitles: '导出时烧录字幕',
  pickAsset: '选择素材',
  timelineTitle: '时间轴',
  subtitlePlaceholder: '字幕文本',
  timelineTotal: '总时长',
  clipDuration: '时长(ms)',
  clipStart: '起点(ms)',
  timelineEmpty: '还没有片段——用下方输入添加',
  timelineEmptyAction: '从素材添加',
  dropRejectSubtitle: '字幕轨只能放字幕',
  dropRejectAudio: '音频轨只接视频（导出时从视频取音）或音频文件，图片没有音轨可抽',
  dropRejectImage: '图片素材暂不能放视频轨——导出与逐段预览只处理视频片段',
  dropRejectUnsupported: '时间轴不支持这类素材',
  addSubtitle: '加入字幕',
  addClip: '加入轨道',
  trackSubtitle: '字幕轨',
  trackAudio: '音频轨',
  trackVideo: '视频轨',
  templateReferenceRemake: '参考视频复刻（含对比片）',
  templateImageToVideo: '图片→视频→字幕→渲染',
  templateCopyToVideo: '文案→分镜→图→视频',
  templateApply: '套用模板',
  templateTitle: '模板',
  runArtifacts: '个产物',
  statusSkipped: '已跳过',
  runSkippedNoExecutor: '本版本没有该节点的执行器',
  runSkippedBlocked: '上游节点失败，未执行',
  runNone: '还没有运行记录',
  runTitle: '运行',
  runRetry: '重试失败节点',
  runCancel: '取消运行',
  runStart: '运行流程',
  runDisabledBusy: '流程正在运行中，请等待本次结束',
  runDisabledEmpty: '先从左侧节点库添加节点，再运行流程',
  runDisabledIssues: '还有 {count} 个流程问题，修好后再运行',
  issuePlanned: '预留节点不可运行',
  issueCycle: '图里有环',
  issueDangling: '连线指向不存在的节点',
  issueSelfLoop: '节点连到自己',
  issuePort: '端口类型不匹配',
  issueRequired: '必填参数为空',
  issueShot: '镜 {n}',
  validationOk: '流程可运行',
  validationTitle: '流程校验',
  issueFocusHint: '点击高亮对应节点',
  paneCanvas: '工作流画布',
  canvasEdgesCount: '条连线',
  canvasNodesCount: '个节点',
  canvasNodeLabel: '节点名称',
  canvasNodeLabelHint: '自定义名称（显示在节点和引用里），留空则用节点类型名',
  canvasRefsTitle: '引用',
  canvasRefsEmpty: '没有上游引用',
  canvasRefsHint: '上游连线即引用，删掉即断线',
  canvasRefRemove: '移除引用',
  canvasPickPlaceholder: '选择文件',
  canvasPickSearch: '搜索名称或文件',
  canvasPickEmpty: '没有匹配项',
  canvasPickAssetTitle: '选择素材',
  canvasPickResourceTitle: '选择资源',
  canvasPickNone: '清除选择',
  canvasPickNoFile: '未关联文件',
  canvasPickClearQuery: '清空搜索',
  canvasPickHint: '↑↓ 选择 · Enter 确认 · Esc 关闭',
  canvasNoParams: '这个节点暂时没有参数',
  canvasGeneratePromptHint: '上游分镜合成的提示词会拼在这段前面，这里只补额外要加的词。',
  canvasEffectivePrompt: '最终提示词（即实际送模型的文本）',
  canvasShotActiveFor: '已按下游激活',
  canvasSelfLoop: '节点不能连到自己',
  nodeCreativeInput: '创作输入',
  nodeScript: '脚本',
  nodeStoryboard: '分镜',
  nodeAssetReference: '素材引用',
  nodeResourceReference: '资源引用',
  nodeMotionTrack: '运动轨迹',
  nodeImageGenerate: '图片生成',
  nodeVideoGenerate: '视频生成',
  nodePreview: '预览',
  nodePublishAsset: '发布素材',
  nodeSubtitle: '字幕',
  nodeRender: '渲染',
  nodeLipSync: '口型同步',
  nodeFaceSwap: '换脸',
  nodeVoiceSynthesize: '语音合成',
  plannedLipSync: '口型/唇形能力暂未开放',
  plannedFaceSwap: '换脸能力暂未开放',
  plannedVoice: '音色元数据（合成请用语音工具）',
  nodeExternal: '外部节点',
  paramExternalClass: '原始类型',
  paramExternalConfig: '原始配置（JSON）',
  externalNotRunnable: '来自 ComfyUI / LiblibAI 工作流，保留供查看，本项目不运行它',
  canvasExternalTag: '外部',
  canvasPalette: '节点库',
  canvasLibraryHint: '搜索节点',
  canvasLibraryEmpty: '没有匹配的节点',
  canvasGroupInput: '提示词',
  canvasGroupStory: '分镜与素材',
  canvasGroupGenerate: '生成',
  canvasGroupFinishPlanned: '后期与交付（规划中）',
  canvasNoExecutorTag: '不执行',
  canvasNoExecutorHint: '该节点可加入画布并保存，但本版本没有执行器；运行时会跳过，不产出结果。',
  canvasGroupPlanned: '预留能力',
  canvasOnboardingTitle: '选一个模板，立刻跑通整条链路',
  canvasOnboardingHint: '模板自带示例文案与参数，改几个字就能跑。',
  canvasOnboardingBlank: '从空白画布开始',
  canvasOnboardingImport: '导入 ComfyUI / LiblibAI 工作流',
  canvasOnboardingNodes: '{n} 个节点',
  canvasAutoLayout: '自动排列',
  canvasQuickAdd: '在这里加节点',
  canvasQuickAddHint: '输入名字，回车放置',
  canvasRunNodeShort: '只跑这个节点',
  canvasCached: '缓存',
  canvasProgress: '运行中 {done}/{total}',
  canvasLibraryToggle: '收起 / 展开节点库',
  canvasDragHint: '拖到画布上，松手即落在落点',
  canvasOutputPreview: '产出预览',
  canvasAddToTimeline: '送入时间轴',
  canvasAddToTimelineHint: '把这段视频产物追加到当前项目时间轴末尾',
  timelineOpenCanvas: '回开画布',
  timelineOpenCanvasHint: '跳到产出这段片段的画布节点',
  timelineOpenCanvasMissing: '画布上找不到产出节点',
  retakeShot: '重拍这一镜',
  retakeShotMissing: '找不到这个镜头，无法重拍',
  episodeAddToTimeline: '整集入轨',
  episodeAddToTimelineHint: '按镜号补齐缺失片段，已有剪辑不动',
  episodeAddTimelineDone: '已入轨 {n} 段（音频 {a} 段）；{m} 镜缺少产物',
  timelineClipUpdates: '{n} 个片段可更新',
  timelineClipUpdatesApply: '更新这些片段',
  timelineClipUpdatesDone: '已更新 {n} 个片段',
  timelineSelect: '切换时间轴',
  timelineDuplicate: '复制为副本',
  timelineDuplicateDone: '已复制为「{name}」，原时间轴保留未动',
  canvasCloseInspector: '关闭参数面板',
  canvasReplaceTemplate: '用这张模板替换当前画布？',
  canvasReplaceImport: '用导入的工作流替换当前画布？',
  canvasReplaceTitle: '替换画布',
  canvasReplaceBody: '当前节点图会被替换。可用 Ctrl/Cmd+Z 撤销。',
  canvasReplaceConfirm: '替换',
  canvasReplaceCancel: '取消',
  workflowImportEpisode: '导入本集工作流',
  workflowImportEpisodeHint: '把本集分镜映射成工作流（一集一张图）',
  workflowImportEpisodeDone: '已导入 {name}',
  workflowImportEpisodeFailed: '导入失败',
  workflowImportReplace: '导入会用本集分镜替换当前画布，确定继续？',
  modelDefaultTag: '默认',
  modelDefaultHint: '默认模型：',
  canvasStatusEmpty: '空画布',
  canvasStatusPlannedOnly: '只有规划中节点——没有阻塞项，只是它们还没有执行器',
  canvasAdd: '加入画布',
  canvasParams: '节点参数',
  canvasFit: '适配窗口',
  canvasEmpty: '从左侧节点库添加节点',
  canvasPlannedTag: '未提供',
  canvasAutoSave: '改动自动保存到本集工作流',
  canvasLogs: '工作日志',
  canvasMaximize: '全屏画布',
  canvasRestore: '退出全屏',
  paramBrief: '创作诉求',
  paramScript: '文案',
  paramShots: '分镜数',
  paramNote: '备注',
  paramAsset: '素材',
  paramResource: '资源',
  paramPath: '已选文件',
  paramShotId: '镜头 ID',
  paramModel: '模型',
  paramVoice: '音色',
  paramSpeechInstruction: '语气指令',
  paramSpeechSpeed: '语速',
  paramPrompt: '提示词',
  paramPromptSkill: '提示词辅助 skill',
  paramRatio: '比例',
  paramSize: '尺寸',
  paramDuration: '时长（秒）',
  paramResolution: '分辨率',
  exportPreset: '导出预设',
  exportPresetCustom: '自定义规格',
  exportPresetKeepRatio: '沿用预设比例',
  exportPresetSave: '存为预设',
  exportPresetRemove: '删除预设',
  exportPresetNamePlaceholder: '预设名称（1-40 字）',
  paramReferenceVideo: '参考视频',
  paramCompare: '同时生成对比片',
  paramAssetName: '素材名',
  paramResourceName: '资源名',
  paramResourceDescription: '资源设定',
  ratioSquare: '1:1',
  ratioPortrait: '3:4',
  ratioLandscape: '16:9',
  ratioVertical: '9:16',
  resolutionDefault: '模型默认',
  resolution480: '480P',
  resolution768: '768P',
  resolution2k: '2K',
  resolution1080: '1080P',
  publishPlatform: '发布平台',
  publishNone: '不套预设',
  publishMeta: '发布文案',
  publishTitle: '标题',
  publishTitlePlaceholder: '如 {project} · {episode}',
  publishDescription: '描述',
  publishDescriptionPlaceholder: '这条片子讲什么；也支持 {date} / {shots}',
  publishTags: '话题',
  publishTagsPlaceholder: '空格或逗号分隔',
  publishFiles: '交付文件',
  publishOk: '标题与话题都在该平台上限内。',
  publishSlices: '附带切片画幅',
  publishSlicesHint: '每个画幅是独立渲染任务、各自进度，不并进主成片',
  publishSlicesSubmitted: '已提交 {n} 个切片渲染',
  publishSlicesNone: '所选画幅都没法从这条时间轴派生出来',
  publishSlicesFailed: '切片渲染未提交',
  exportAll: '批量导出',
  exportAllRunning: '提交中…',
  exportAllHint: '本项目每条时间轴各排一个渲染任务（各自按自己的发布预设）',
  exportAllQueued: '已排入 {n} 个渲染任务',
  reviewExport: '审片包',
  reviewExportHint: '导出一份审片包：代理视频（长边 640、约 800k）+ 同名字幕 + <基名>.review.json，用来发给别人看片。只写本地 outputs，不上传',
  reviewExportQueued: '审片包已排队：{name}（完成后同目录另有字幕与 review.json）',
  reviewPackageReady: '审片包就绪 · {targets} 镜 · {notes} 条评论',
  reviewPackageNoSubtitle: '这条时间轴没有字幕片段，包里不含 srt',
  reviewUpload: '上传换链接',
  reviewUploadHint: '把这份审片包传到审片服务器，换一条可以直接发出去的链接。链接就是唯一凭据，评审人不需要账号。断网也能先导出，上传是单独一步',
  reviewUploading: '上传中…',
  reviewUploaded: '审片链接已生成：{url}（复制发出去即可）',
  reviewUploadNoSubtitle: '未带字幕',
  reviewUploadNotesSkipped: '服务器没接收的评论：',
  reviewCopyLink: '复制',
  reviewCopied: '链接已复制',
  reviewCopyFailed: '写不进剪贴板：请手动选中链接复制',
  reviewNotes: '导入评论',
  reviewNotesHint: '把评审人写的内容带回来：贴他发回的 .json 文件路径，或者直接贴 JSON 内容。评论会按当前这条时间轴校验——不认识的镜头、越界的时间码一律拒收，不做猜测',
  reviewNotesPlaceholder: 'review.json 的路径，或直接贴 JSON',
  reviewNotesApply: '导入',
  reviewNotesClose: '关闭',
  reviewNotesImported: '已导入 {added} 条评论（{duplicates} 条重复已跳过）',
  reviewNotesRejected: '{n} 条未收下：{detail}',
  reviewNotesBadge: '{n} 条评论',
  reviewBoardTitle: '审片意见',
  reviewBoardPending: '待处理 {n}',
  reviewBoardResolvedCount: '已处理 {n}',
  reviewBoardOrphanCount: '目标已失效 {n}',
  reviewBoardPendingOnly: '只看待处理',
  reviewBoardShowAll: '显示全部',
  reviewBoardEmpty: '还没有审片意见。先导出审片包，评审人回传后用「导入评论」带回来。',
  reviewBoardOrphan: '所属镜头已不在时间轴上',
  reviewBoardShot: '镜头 {n}',
  reviewBoardWhole: '整片',
  reviewBoardGoTo: '定位到这个时刻',
  reviewBoardResolve: '标记已处理',
  reviewBoardReopen: '撤销已处理',
  reviewBoardSaveFailed: '评论保存失败：{detail}',
  reviewBoardAllResolved: '待处理已清空——切回「显示全部」可以回看已处理的。',
  reviewBoardResolvedNote: '已标记为处理',
  exportAllFailed: '{n} 条时间轴没能排入',
  exportAllNone: '本项目还没有任何时间轴带视频内容',
  rename: '改名',
  save: '保存',
  cancel: '取消',
  resourceNamePlaceholder: '名称',
  notePlaceholder: '备注（可选）',
  noResources: '这个剧集还没有创作资源',
  addResource: '新建资源',
  alreadyRegistered: '该产物已登记过',
  previewOutput: '预览产出',
  outputMissing: '产物文件不在产出目录里',
  filterAll: '全部素材',
  filterImage: '只看图片',
  filterVideo: '只看视频',
  filterAudio: '只看音频',
  kindRole: '角色',
  kindCostume: '服装',
  kindScene: '场景',
  kindProp: '道具',
  kindBrand: '品牌',
  kindStyle: '风格',
  kindVoice: '音色',
  sectionEpisode: '集',
  episodeNone: '暂无集',
  episodeNo: '集号',
  episodeNoHint: '从 0 起；留空沿用当前集号',
  episodeNew: '新建集',
  episodeRename: '重命名集',
  episodeRemove: '删除集',
  // P2：删除二次确认 + 重复剧集合并去重
  removeProjectConfirmTitle: '删除剧集「{name}」？',
  removeProjectConfirmBody: '将同时删除 {episodes} 集、{shots} 个分镜、{workflows} 张工作流、{assets} 条已登记素材。',
  removeEpisodeConfirmTitle: '删除第 {name} 集？',
  removeEpisodeConfirmBody: '将同时删除本集 {segments} 段、{shots} 个分镜、{refs} 条素材引用、{workflows} 张工作流。',
  removeIrreversible: '此操作不可恢复。',
  removeConfirmYes: '确认删除',
  removeConfirmNo: '取消',
  dupeSeriesBadge: '{groups} 组重名 · 共 {n} 个',
  dupeSeriesHint: '有多个剧集同名。先合并去重，免得分不清哪一集装着你改过的分镜。',
  dupeSeriesMerge: '合并去重',
  dupeSeriesMergeTitle: '合并同名剧集「{name}」',
  dupeSeriesMergeBody: '保留其中一个剧集，其集数与素材保留；其余 {n} 个将被删除。合并前请先查看各剧集内容。',
  dupeSeriesKeep: '保留',
  dupeSeriesMergeDone: '已将 {n} 个重名剧集合并到「{name}」',
  dupeSeriesNoDupes: '没有重名的剧集',
  // P3：输出目录
  outputDirChipUnset: '输出目录未设置',
  outputDirChipSet: '输出目录',
  outputDirUnsetWarn: '尚未设置输出目录。生成的图片与视频可能保存失败，成片导出一定会失败。建议先设置再开始创作。',
  outputDirWarnStay: '去设置',
  outputDirWarnEnter: '仍然进入',
  outputDirDialogTitle: '输出目录',
  outputDirDialogHint: '输出目录来自插件配置 outputsDir（默认 ./outputs）。要更换请修改该插件配置并重启应用，工作台运行时无法即时修改。',
  // 导演2：连续性检查
  continuityNoRef: '角色「{name}」没有参考图——跨镜头长相容易漂。',
  continuityMultiRole: '本镜有多个角色（{names}）——多张参考图互相竞争，容易穿帮。',
  continuityRemind: '生成前请核对：首尾帧是否为同一角色、服装道具是否连贯、场景光线是否接续。',
  continuityHint: '连续性检查（只做提醒，不会拦截生成）',
  // 导演3：节奏标记
  beatTagLabel: '节奏标记',
  beatTagNone: '无',
  beatTagHook: '钩子',
  beatTagSuspense: '悬念',
  beatTagTwist: '反转',
  beatTagClose: '收束',
  beatTagHint: '给每个镜头标上节奏点，下方节奏带会显示整集的节奏形状。',
  rhythmMarkedCount: '{total} 镜中已标 {n} 镜',
  rhythmNoHook: '没有镜头标为「钩子」——黄金前 3 秒需要钩子。',
  rhythmNoClose: '没有镜头标为「收束」——结尾需要留扣子或落点。',
  rhythmDistribution: '节奏分布',
  episodeResourcesSelected: '本集已选',
  episodeResourcesAll: '剧集资源',
  episodeResourcesAllHint: '本剧所有集登记过的资源；哪怕当前没有集用到，也留在这里备用。',
  episodeRefsHint: '只存引用，不复制本体',
  episodeRefsEmpty: '本集还没有选素材或资源',
  episodeRefsBrowse: '去剧集资源里选',
  episodeRefMissing: '引用已失效',
  episodeRefCategory: '分类',
  episodeCategoryUngrouped: '未分组',
  episodeCategorySynced: '分类已同步到本剧和所有引用它的集。',
  episodeAddResource: '加入本集',
  episodeAddAsset: '把素材加入本集',
  episodeAssetTag: '素材',
  episodeWorkspaceTitle: '本集工作区',
  episodeScriptSaved: '已保存',
  episodeScriptDirty: '未保存',
  episodeScriptSaving: '保存中…',
  episodeScriptFailed: '保存失败',
  episodeTotalDuration: '总时长 {n} 秒',
  episodeCardTitle: '本集编剧卡',
  episodeCardHint: '一句话梗概必填，目标 / 核心矛盾 / 爽点兑现 / 集尾钩子各写一件具体的事。是付费卡点集就勾上「付费卡点」。生成时由模型填写，也可以在这里手改。',
  episodeCardLogline: '一句话梗概',
  episodeCardGoal: '本集目标',
  episodeCardConflict: '核心矛盾',
  episodeCardPayoff: '爽点兑现',
  episodeCardHook: '集尾钩子',
  episodeCardPaywall: '付费卡点',
  episodeCardFailed: '分集表保存失败',
  episodeOutlineTitle: '分集表',
  episodeOutlineHint: '把剧本或一句创意变成分集表，一次建好对应各集（标题 + 梗概等卡片），建完就出现在顶部下拉框，可逐集继续写正文。',
  episodeOutlineCount: '集数（留空按剧情自动）',
  episodeOutlineSuggest: '建议集数',
  episodeOutlineSuggesting: '估算中…',
  episodeOutlineSuggested: '建议 {episodes} 集、每集 {segments} 段、每段 {shots} 镜——生成前可手改上方集数',
  episodeOutlineGenerate: '生成并建集',
  episodeOutlineGenerating: '生成中…',
  episodeOutlineGenerated: '已按分集表建好 {n} 集，可在顶部下拉框切换',
  episodeOutlineEmptyRows: '分集表没有可用行，未建集',
  episodeOutlineFailed: '分集表操作失败',
  episodeOutlineNoModel: '请先选择一个文本模型',
  episodeOutlineNoScript: '请先写剧本——集数按剧本内容估算',
  rhythmTitle: '节奏体检',
  rhythmRun: '跑节奏体检',
  rhythmRunning: '体检中…',
  rhythmChecked: '已检查 {n} 集',
  rhythmEmpty: '未发现结构缺项',
  rhythmWarn: '缺项',
  rhythmHint: '提示',
  rhythmSkipped: '跳过 {n} 项',
  rhythmFailed: '节奏体检失败',
  sceneHeadingTitle: '场次',
  sceneIntExt: '内外景',
  sceneUnset: '未标',
  sceneInt: '内景',
  sceneExt: '外景',
  sceneIntExtValue: '内外景',
  sceneLocation: '地点',
  sceneTimeOfDay: '时间',
  sceneTimeDay: '日',
  sceneTimeNight: '夜',
  sceneTimeDawn: '黎明',
  sceneTimeDusk: '黄昏',
  sceneCharacters: '出场角色（用顿号或逗号分隔）',
  segmentTitle: '分段',
  segmentAdd: '新建分段',
  segmentEmpty: '还没有分段——先新建一段并写下提示词。',
  segmentName: '第 {n} 段',
  segmentExpand: '展开',
  segmentCollapse: '收起',
  segmentPromptLabel: '分段提示词',
  segmentPromptPlaceholder: '这几秒里：谁、在哪、发生什么…',
  segmentDurationLabel: '秒数',
  segmentSkillLabel: '选择分段技能',
  segmentTextModel: '分镜文本模型',
  segmentVideoTooLong: '一键生成视频只支持 30 秒以内的分段；超过 30 秒请先生成分镜，再逐镜生成视频。',
  skillsPaneTitle: '技能库',
  skillsPaneDesc: '导演库 / 逆向库 / 制作库 / 环节技能库（本地）；云端库：从 threevideo 导入。',
  skillKindDirector: '导演库',
  skillKindReverse: '逆向库',
  skillKindProduction: '制作库',
  skillKindStage: '环节技能库',
  skillKindDirectorDesc: '提示词 → 专业分镜',
  skillKindReverseDesc: '图片 / 短视频 → 可编辑提示词',
  skillKindProductionDesc: '剧本 → 分集分段分镜与实体设定',
  skillKindStageDesc: '分环节技能：分集规划 / 分镜调度 / 人物场景 / 成稿校验',
  skillImportLabel: '导入技能',
  skillImportPlaceholder: '本地路径，或 https://…/skill.json',
  skillImportAction: '导入',
  skillImportDone: '已导入 {name}',
  skillImportFailed: '导入失败',
  skillBuiltin: '内置',
  skillDisabled: '已禁用',
  skillToggleOn: '启用',
  skillToggleOff: '禁用',
  skillRemove: '删除',
  skillReveal: '打开目录',
  skillEmpty: '这个库还没有技能',
  skillLoadFailed: '技能库读取失败',
  skillRemoveConfirm: '删除技能 {name}？（会先备份到 _backup）',
  skillRemoved: '已删除 {name}',
  skillCreateToggle: '手动新建',
  skillNameLabel: '名称',
  skillNamePlaceholder: '例如：写实广告分镜',
  skillDescriptionLabel: '说明',
  skillDescriptionPlaceholder: '这个技能用来做什么（可选）',
  skillPromptLabel: '提示词模板',
  skillPromptPlaceholder: '粘贴技能正文…',
  skillSaveAction: '保存技能',
  skillSaved: '已保存 {name}',
  skillBuiltinReadonly: '内置技能只读，只能禁用',
  skillPackTitle: '技能包',
  skillPackDesc: '把技能、提示词、工作流模板打成一个 .json，换机器导进来就能用。',
  skillPackName: '包名',
  skillPackVersion: '版本',
  skillPackAuthor: '作者署名（可选）',
  skillPackAuthorLine: '来自 {author}',
  skillPackIncludeBuiltins: '连内置技能一起打包（自包含）',
  skillPackExport: '打包导出',
  skillPackExported: '已保存到 {path}',
  skillPackSummary: '{skills} 条技能 · {prompts} 条提示词 · {workflows} 个模板',
  skillPackImportPlaceholder: '技能包 .json 的路径',
  skillPackInspect: '预检',
  skillPackDoImport: '导入',
  skillPackConflicts: '{count} 条同 id 会生成副本',
  skillPackChecksumBad: '内容与校验和不符',
  skillPackImported: '已导入 {skills} 条技能 / {prompts} 条提示词 / {workflows} 个模板',
  skillPackCopied: '{count} 条生成了副本（没有覆盖你原有的）',
  skillPackFailed: '技能包操作失败',
  skillCloudTab: '云端库',
  skillCloudDesc: '从 threevideo 拉取技能包与技能条目，需先登录 threevideo 网站。',
  skillCloudPacksTitle: '云端技能包',
  skillCloudPacksDesc: '整包导入，含技能、提示词与工作流模板。',
  skillCloudEmpty: '当前账号还看不到云端技能包。',
  skillCloudSync: '导入此包',
  skillCloudSynced: '已导入云端包 {name} v{version}：{skills} 条技能 / {prompts} 条提示词 / {workflows} 个模板',
  skillCloudFailed: '云端技能库操作失败',
  skillCloudSubscribed: '已订阅',
  skillCloudOutdated: '有更新',
  skillCloudDefinitionsTitle: '云端技能条目（{count} 条）',
  skillCloudDefinitionsDesc: '筛选后逐条导入；本地已有同 id 时生成副本，不覆盖你的修改。',
  skillCloudDefKindLabel: '按库',
  skillCloudDefCategoryLabel: '按分类',
  skillCloudCategoryAll: '全部',
  skillCloudDefSearchPlaceholder: '搜索名称 / 说明 / 标签',
  skillCloudDefEmpty: '没有符合条件的技能条目。',
  skillCloudDefCount: '已显示 {shown} / {total} 条',
  skillCloudDefMore: '再显示 30 条',
  skillCloudImportOne: '导入此条',
  skillCloudImportedOne: '已导入 {name}',
  skillCloudImportedOneCopy: '已把 {name} 导成副本（本地版本保留）',
  skillCloudSubscribeFailed: '已导入到本地，但订阅没记上',
  skillCloudSubmitLabel: '投稿到团队',
  skillCloudSubmitPlaceholder: '技能包 .json 的本地路径',
  skillCloudSubmitAction: '提交待审',
  skillCloudSubmitDone: '已提交 {name} v{version} 待审（{skills} 条技能 / {prompts} 条提示词 / {workflows} 个模板）。团队成员审核通过前，只有你自己能看到。',
  skillCloudSubmitNoTeams: '你还没有加入任何团队：投稿需要团队来审核。',
  skillCloudTeamsFailed: '团队列表拉取失败',
  skillCloudSubmitRejected: '以下条目没有投上去',
  skillCloudReviewTitle: '待审投稿',
  skillCloudReviewEmpty: '这个团队暂时没有待审投稿。',
  skillCloudReviewRefresh: '重新拉取',
  skillCloudReviewOpen: '看全文',
  skillCloudReviewClose: '收起',
  skillCloudReviewApprove: '通过',
  skillCloudReviewReject: '驳回',
  skillCloudReviewNote: '审核意见（驳回必填）',
  skillCloudReviewNoteRequired: '驳回要写清原因：作者据此改稿。',
  skillCloudReviewApproved: '已通过 {name} v{version}：团队成员现在能看到它了。',
  skillCloudReviewRejectedDone: '已驳回 {name} v{version}：意见会回到作者那里。',
  skillCloudReviewFailed: '审核失败',
  skillCloudReviewPending: '待审',
  skillCloudReviewRejectedState: '已驳回',
  skillCloudReviewSelf: '自审',
  skillCloudReviewAuthorNote: '作者说明',
  skillCloudPromote: '晋升官方',
  skillCloudPromoted: '已把 {name} v{version} 晋升进官方库。',
  skillCloudPromoteFailed: '晋升失败',
  skillsHint: '技能保存在工作台数据目录的 skills/ 下；内置技能只读但可以禁用。',
  skillsRefresh: '刷新',
  skillInsert: '插入 Skill',
  skillInsertHint: '选中后插入文本区；在文本区删掉标记后会重新出现在这里',
  quickTabProduce: '内容生产',
  quickTabPrompt: '提取提示词',
  // ---- 快速创作简化版（QUICK-CREATE-REDESIGN v1.2 §4）----
  quickRefsLabel: '参考图',
  referenceImageTag: '参考图{n}',
  quickRefsBase: '底图',
  quickRefsAdd: '添加',
  quickRefsEmptyHint: '参考图，可以多张；拖拽缩略图可调整顺序',
  quickAdvanced: '高级参数',
  quickAdvancedDefaults: '当前：{model} · {size}',
  quickAdvancedHint: '跟随默认设置',
  quickGenShortcut: 'Ctrl/⌘ + Enter',
  quickSkillLabel: '技能选择',
  quickSkillNone: '技能选择（可选）',
  promptSkillExpand: '提示词扩写',
  promptSkillOptimize: '提示词优化',
  promptSkillVisualize: '画面化描述',
  promptSkillVideoAssist: '视频提示词助手',
  generateRewriteFailed: '技能改写失败',
  generateRewriteEmpty: '改写后的提示词为空',
  generateRewriting: '改写中…',
  generateUseSelectedImageHint: '先在「素材」面板选中一张图片，再点这里填入。',
  generateUseSelectedVideoHint: '先在「素材」面板选中一段视频，再点这里填入。',
  projectSyncPullHint: '还没有云端项目或本机基线：先提交到云端建立云端项目，之后才能拉取为副本。',
  projectSyncInspectHint: '先在左侧填「项目包目录」，再点预检。',
  projectSyncImportPackageHint: '先在左侧填「项目包目录」，再点导入。',
  skillImportNeedsSource: '先填本地路径或 https://…/skill.json，再点导入。',
  skillImportEntryHint: '从本地路径或网址导入一条现成技能；不会覆盖你改过的版本。',
  skillPackEntryHint: '把技能、提示词、工作流模板打成一个 .json，用于换机器时整体迁移。',
  skillCreateEntryHint: '手动写一条新技能：填名字、提示词和描述，存进当前库。',
  skillPackInspectHint: '先填技能包 .json 的路径，再点预检。',
  skillPackImportHint: '先预检并显示兼容，才能导入。',
  timelineAddClipHint: '先在下拉里选一个素材，再加入轨道。',
  timelineAddSubtitleHint: '先输入字幕文本，再加入轨道。',
  timelineBatchSubtitlesHint: '先粘贴一段台词，再批量切成字幕。',
  timelineExportCancelHint: '只有导出进行中才能取消。',
  voiceCloneNeedsSample: '先选择样本音频并填音色名，再点复刻音色。',
  episodeResourceNoPreview: '还没有参考图，暂无预览。',
  studioSkillLabel: '逆向 Skill',
  studioSources: '引用来源',
  studioSourcesHint: '本地素材或视频 URL；最多 8 个。',
  studioSourcesEmpty: '还没有引用——添加图片、视频或视频 URL。',
  studioSourcesMissing: '还没有本地可引用的素材：先在「内容生产」生成一张图或一段视频，或到素材面板把产物登记为素材；也可以直接粘贴视频 URL。',
  studioSourceAsset: '素材',
  studioSourceOutput: '产物',
  studioSourceLimit: '最多选择 {n} 个引用',
  studioAddSource: '添加引用',
  studioAddUrl: '添加 URL',
  studioUrlLabel: '视频 URL',
  studioUrlPlaceholder: '粘贴视频链接（抖音 / B站 / YouTube / 小红书等）',
  studioUrlHint: '通过 video-downloader Skill 解析并下载；也支持 MP4 等视频直链。下载后会保存到输出目录。',
  studioUrlInvalid: '请输入 http(s) 视频链接',
  studioUrlDuplicate: '这个 URL 已经添加过',
  studioRulesLabel: '提取要点',
  studioRulesPlaceholder: '例如：重点描述人物外观、镜头语言与光影；忽略水印与字幕。',
  studioReaVideo: '深度逆向（rea-video）',
  studioReaVideoHint: '对视频按 rea-video 口径逐镜取证并输出逐镜提示词（Markdown）；不使用所选逆向 Skill。优先用本地 CLI，未安装时用当前文本模型同口径分析。首次运行可能下载模型。',
  studioModelLabel: '文本模型',
  studioModelEmpty: '默认（应用视觉模型）',
  studioExtractAction: '提取提示词',
  studioExtracting: '提取中…',
  studioExtracted: '已合并 {n} 段结果',
  studioExtractFailed: '提取失败',
  studioExtractCancelled: '已取消提取，草稿保持原样。',
  studioExtractEmpty: '没有提取到可用内容：换一个文本模型或调整提取要点再试。',
  studioExtractPartial: '已合并 {ok} 段；{failed} 个引用失败',
  studioExtractCancel: '取消',
  studioExtractingProgress: '提取中 {done}/{total}…',
  studioCopied: '已复制到剪贴板',
  studioCopyFailed: '复制失败',
  generatePromptAddLibrary: '存入提示词库',
  promptLibraryPaneTitle: '提示词库',
  promptLibraryDesc: '常用提示词集中管理：搜索、分类、改内容、删除；一键带入生图框。',
  promptLibrarySearch: '搜索提示词',
  promptLibraryAll: '全部分类',
  promptLibraryScopeLabel: '范围',
  promptLibraryScopeAll: '全部提示词',
  promptLibraryScopeEpisode: '本集提示词',
  promptLibraryScopeProject: '整剧通用',
  promptLibraryScopeHint: '整剧通用不限定单集；点条目右侧「归到本集」即可绑定到当前集。',
  promptLibraryAssignEpisode: '归到本集',
  promptLibraryAssigned: '已归到本集：{name}',
  promptLibraryEpisodeSaved: '已存入本集提示词库：{name}',
  promptLibraryEpisodeNeedsOne: '先选一集——本集提示词要归属到具体哪一集。',
  promptLibraryNew: '新增',
  promptLibraryRefresh: '刷新',
  promptLibraryEmpty: '还没有提示词。点「新增」或从别处把提示词存进来。',
  promptLibraryFilteredEmpty: '没有匹配的提示词',
  promptLibraryApply: '使用',
  promptLibraryApplyTitle: '仅带入生图框，不改变归属',
  promptLibraryDelete: '删除',
  promptLibraryDeleteConfirm: '确定删除这条提示词吗？删除后无法恢复。',
  promptLibraryCancel: '取消',
  promptLibraryConfirm: '确定',
  promptLibrarySave: '保存',
  promptLibrarySaved: '提示词已保存',
  promptLibraryAdded: '已加入提示词库',
  promptLibraryRemoved: '已删除提示词',
  promptLibraryLoadFailed: '提示词库读取失败',
  promptLibrarySaveFailed: '提示词保存失败',
  promptLibraryDeleteFailed: '提示词删除失败',
  promptLibraryEditorTitle: '编辑提示词',
  promptLibraryNewTitle: '新增提示词',
  promptLibraryContentLabel: '内容',
  promptLibraryContentPlaceholder: '在这里写提示词…',
  promptLibraryCategoryLabel: '分类',
  promptLibraryUntitled: '未命名提示词',
  promptLibraryCount: '共 {n} 条',
  promptCategoryGeneral: '通用',
  promptCategoryCharacter: '角色',
  promptCategoryScene: '场景',
  promptCategoryShot: '分镜',
  promptCategoryCamera: '运镜',
  promptCategoryDialogue: '对白',
  promptCategorySound: '音效',
  promptCategoryStyle: '风格',
  promptCategoryOther: '其它',
  studioNoEpisode: '请先新建一集',
  studioLoadFailed: '提取提示词读取失败',
  shotRefAdd: '为本镜选择图片 / 视频',
  shotRefImagesHint: '图片生成将带 {n} 张参考图',
  shotRefImagesNone: '这些引用里没有可用的参考图',
  shotRefImagesTitle: '参考图只用于图片生成；视频仍按视频提示词生成',
  shotRefSkipped: '{n} 条引用未带上（没有参考图 / 不是图片）',
  shotPromptSubjectsHint: '分镜提示词将拼入 {n} 条引用资源的文字描述（名称 / 备注，不是图片）',
  shotPromptSubjectsTitle: '引用资源的名称与备注会拼进分镜提示词；视频仍按视频提示词生成',
  shotMultiRoleRoles: '同镜有多个角色：{names}',
  shotMultiRoleHint: '多个角色的参考图会互相竞争。生成照常执行；建议每镜只留一个主角带参考图，其他角色靠提示词出现。',
  episodeSyncWorkflow: '同步到工作流',
  episodeSyncWorkflowHint: '用当前最新分镜生成/覆盖本集工作流，重复点击即刷新',
  episodeSyncWorkflowDone: '分镜已同步到 {name}',
  episodeSyncWorkflowFailed: '同步失败',
  episodeExport: '导出本集',
  episodeExportDone: '本集已导出到 {path}',
  episodeExportFailed: '导出失败',
  screenplayExport: '导出编剧包',
  screenplayExportHint: '把分集表、人物小传、场景表与连续性清单写成一份 Markdown（纯文本、不调模型；缺字段显示占位）',
  screenplayExportDone: '编剧包已导出到 {path}',
  episodeImport: '导入本集',
  episodeImportHint: '选择「导出本集」生成的 episode.json；导入会新建一集，不覆盖现有内容',
  episodeImportDone: '已导入为第{no}集 · {title}',
  episodeImportFailed: '导入失败',
  segmentRefsLabel: '引用',
  segmentRefsEmpty: '还没有引用——从素材库挑图片或视频。',
  segmentAddRef: '添加引用',
  segmentRefSearch: '搜索图片或视频',
  segmentRefPickerEmpty: '没有可添加的图片或视频',
  segmentRefImages: '图片',
  segmentRefVideos: '视频',
  segmentRefResource: '资源',
  segmentRefRoles: '角色',
  segmentRefScenes: '场景',
  segmentRefProps: '道具',
  segmentRefCostumes: '服装',
  segmentRefOthers: '其他素材',
  segmentGenerateAllImages: '一键生成图片',
  segmentGenerateAllImagesDone: '已生成 {done}/{total} 张图片。',
  segmentGenerateAllVideosDone: '已提交 {done}/{total} 个视频任务，去任务列表看进度。',
  segmentRemove: '删除分段',
  segmentSaveFailed: '分段保存失败',
  segmentAddFailed: '新建分段失败',
  segmentRemoveFailed: '删除分段失败',
  segmentStoryboardPlan: '生成分镜脚本',
  segmentStoryboardNone: '还没有分镜——用本段提示词生成一份。',
  segmentPlanDisabledHint: '先填本段的分段提示词，再生成分镜脚本。',
  segmentGenImagesDisabledHint: '先为本段生成分镜脚本，有了镜头后才能一键生成图片。',
  storyboardSave: '保存分镜',
  shotName: '镜头 {n}',
  shotGenerateImage: '生成图片',
  shotTakeLabel: '版本',
  shotTakeImage: '图片',
  shotTakeVideo: '视频',
  shotGenerateVideo: '生成视频',
  shotGenerating: '生成中…',
  shotQueuePosition: '排队 #{n}',
  shotQueueCancelHint: '点击取消这条排队任务（已发出的请求仍会跑完）',
  segmentQueueStatus: '在跑 {running} · 排队 {queued} · 完成 {done}/{total}',
  segmentQueueCancel: '全部取消',
  segmentQueueCancelQueued: '取消排队中（{n}）',
  segmentQueueCancelQueuedHint: '已有 {n} 条在生成——已发出的请求无法中断，仍会完成并计费',
  segmentQueueRetry: '重试失败 {n} 条',
  segmentQueueProviders: '本批由 {list} 跑',
  segmentQueueStalling: '已连续失败 {n} 条：先核对服务商额度 / 限流 / 网络，再点重试。',
  shotRunsOn: '由 {provider} 跑完',
  shotImageDone: '镜头 {n} 图片已生成。',
  shotImageQueued: '镜头 {n} 图片已提交，去任务列表看进度。',
  shotVideoQueued: '镜头 {n} 视频已提交，去任务列表看进度。',
  shotGenerateFailed: '生成失败',
  refInsertToken: '把 [@{n}] 追加到提示词',
  brandName: 'Three Video',
  brandTagline: '三视创作工作台',
  dockTitle: '三视创作',
  statResources: '创作资源',
  generateParamAuto: '自动（跟随当前生效值）',
  generateImageModel: '图像模型',
  generateVideoModel: '视频模型',
  generateVideoResolution: '分辨率',
  generateModelCatalogUnavailable: '模型目录获取失败，仅可使用「自动」',
  modelNotInProviderCatalog: '服务商目录未列出',
  generateResultTitle: '本次结果',
  generateResultSource: '来源：{value}',
  generateResultSourceUnknown: '来源未知',
  generateResultView: '查看',
  generateResultAsReference: '设为参考',
  generateResultDismiss: '关闭结果',
  assetSearchPlaceholder: '搜索文件名 / 提示词 / 模型',
  storageUsageLabel: '全部项目已登记素材',
  storageUsageFiles: '个文件',
  storageUsageLoading: '读取中…',
  storageRevealFolder: '在文件夹显示',
  storageRevealFailed: '打不开文件管理器——请手动打开：{path}',
  assetSortLabel: '排序',
  assetSortNewest: '最新优先',
  assetSortOldest: '最早优先',
  assetSortLargest: '体积最大',
  assetSortName: '按名称',
  assetSearchEmpty: '没有匹配的素材（试试清空搜索）',
  previewAsReference: '设为参考',
  previewAsLastFrame: '设为尾帧',
  previewAsReferenceVideo: '设为参考视频',
  previewSentReference: '已加入参考图',
  previewSentLastFrame: '已设为尾帧',
  previewSentReferenceVideo: '已设为参考视频',
  storyboardNeedsShotsForPipeline: '还没有分镜：先用上面的脚本生成分镜表，再编排成流水线',
  taskErrorShow: '查看原因',
  taskErrorHide: '收起原因',
  taskErrorHint: '展开这条任务失败的上游原文',
  railAssets: '媒体素材',
  railSkills: '技能库',
  railTasks: '生成任务',
  railHealth: '素材库体检',
  railDefaults: '生效默认值',
  statusReady: '就绪',
  monitorProgram: '节目监视器',
  transportPlay: '播放',
  timelineZoom: '缩放',
  trackVideoId: 'V1',
  transcribePick: '选一段音视频转写',
  transcribeClean: '整理文本',
  transcribeCleanHint: '补句末标点，并在中英文/数字之间加空格',
  transcribeSplit: '断长句',
  transcribeSplitHint: '按标点拆开长字幕；拆出的时间码按字数估算，不是服务端原始时间码',
  transcribeRun: '转写字幕',
  transcribing: '转写中…',
  transcribeDone: '已追加 {n} 条字幕',
  transcribeNoTiming: '服务端只返回了全文、没有分段时间码，无法生成字幕轨。',
  transcribeFailed: '转写失败',
  transcribeHint: '把这段音频送到语音服务转写，并按时间码追加到字幕轨',
  trackAudioId: 'A1',
  trackSubtitleId: 'S1',
  paneError: '该面板出错',
  paneErrorRetry: '重试',
  canvasUndo: '撤销',
  canvasRedo: '重做',
  canvasCopy: '复制节点',
  canvasPaste: '粘贴节点',
  canvasImportWorkflow: '导入工作流',
  canvasExportWorkflow: '导出工作流',
  canvasImportWorkflowDone: '工作流已导入 · {n} 个节点',
  canvasImportWorkflowFailed: '工作流导入失败',
  canvasPasteEmpty: '剪贴板是空的——先选中节点再复制',
  canvasDeleteSelected: '删除选中节点',
  canvasRunNode: '只运行此节点（不含下游）',
  canvasSelected: '已选中',
  nodeErrorDetails: '错误详情',
  clipDuplicate: '复制片段',
  transportPause: '暂停',
  clipResizeStart: '拖动改变片段起点',
  timelineClipMissingAsset: '素材不在本机',
  clipResizeEnd: '拖动改变片段时长',
  fps: '帧率',
  clipSpeed: '变速',
  clipSpeedCurve: '速度曲线',
  speedCurveLinear: '匀速',
  speedCurveIn: '先慢后快',
  speedCurveOut: '先快后慢',
  speedCurveInOut: '两端慢中间快',
  speedCurveHint: '片段总时长不变，只改内部节奏；预览按平均倍率播放，导出按曲线变速。',
  clipFade: '淡入淡出(ms)',
  clipTransition: '转场',
  clipTransitionDuration: '转场时长(ms)',
  clipCrop: '裁剪',
  clipCropX: '裁剪X',
  clipCropY: '裁剪Y',
  clipCropW: '裁剪宽',
  clipCropH: '裁剪高',
  clipCropRemove: '移除裁剪',
  kfTitle: '关键帧',
  kfAdd: '加一帧',
  kfAddHint: '在播放头位置加一帧',
  kfEmpty: '还没有关键帧：在播放头加一帧，再加第二帧就会动起来。',
  kfTime: '时间(ms)',
  kfScale: '缩放',
  kfOpacity: '不透明度',
  kfOffsetX: '横移(%)',
  kfOffsetY: '纵移(%)',
  kfVolume: '音量',
  kfEase: '缓动',
  kfEaseLinear: '线性',
  kfEaseIn: '缓入',
  kfEaseOut: '缓出',
  kfEaseInOut: '缓入缓出',
  kfHint: '留空的格子表示该属性在这一帧没有关键帧；只有一帧时该属性全程取这个值。缓动作用于本帧到下一帧这一段；导出为 ffmpeg 表达式。',
  colorPreset: '调色',
  colorPreset_none: '不调色',
  colorPreset_warm: '暖调',
  colorPreset_cool: '冷调',
  colorPreset_mono: '黑白',
  colorPreset_vivid: '浓郁',
  colorPreset_film: '胶片',
  colorBrightness: '亮度',
  colorContrast: '对比度',
  colorSaturation: '饱和度',
  colorHue: '色相',
  colorLut: 'LUT（.cube）',
  colorLutHint: 'outputs 目录里的文件名，在预设调色之后应用；文件缺失会跳过并提示',
  subtitlePreset: '样式预设',
  subtitleFontFile: '字体文件',
  subtitleFontFileHint: '本机 .ttf/.otf/.ttc 的绝对路径；找不到时退回内置字体',
  subtitlePreset_plain: '纯白',
  subtitlePreset_outline: '描边',
  subtitlePreset_box: '底色块',
  subtitlePreset_flower: '花字',
  subtitlePreset_vertical: '竖屏安全区',
  subtitlePresetApplyAll: '「{preset}」套到全部（{count}）',
  subtitlePresetApplyAllHint: '样式预设只套样式；版式模板（竖屏安全区）会同时改字号与位置',
  subtitlePresetApplyAllDone: '已把「{preset}」套用到 {count} 条字幕',
  subtitlePresetApplyAllDoneSame: '已把「{preset}」套用到 {count} 条字幕，另 {same} 条本来就是该样式',
  subtitlePresetApplyAllNoop: '{count} 条字幕本来就是「{preset}」，没有改动',
  subtitleSpeakerColors: '按说话人分色',
  subtitleSpeakerColorsHint: '同一说话人同色；说话人取自片段字段或「名字：」前缀，旁白保持白色',
  subtitleSpeakerColorsDone: '已按 {speakers} 位说话人给 {count} 条字幕分色',
  subtitleSpeakerColorsNoop: '{speakers} 位说话人的字幕已经是这套配色，没有改动',
  subtitleSpeakerColorsNone: '没有识别到说话人：字幕里既没有说话人字段，也没有「名字：」前缀',
  subtitleOutline: '描边(px)',
  subtitleOutlineColor: '描边颜色',
  subtitleBackground: '底色',
  subtitleBackgroundOpacity: '底色不透明度',
  trackFade: '淡入淡出',
  audioTools: '音频设置',
  trackCutPoints: '情绪切点',
  cutPointAdd: '打点',
  cutPointClear: '清空',
  cutPointExists: '{time} 已经有一个切点了',
  cutPointFull: '情绪切点最多 {max} 个，先清空一些再打',
  cutPointOutOfRange: '情绪切点只在 0–30 分钟内生效，请把播放头移回范围内',
  cutPointCleared: '已清空 {count} 个情绪切点',
  trackBeatGrid: '节拍',
  beatGridNone: '未检测',
  beatDetect: '检测节拍',
  beatDetecting: '检测中…',
  beatDetectDone: '检测到 {bpm} BPM，拍点已画在泳道上，拖片段会自动吸附',
  beatDetectFailed: '节拍检测失败',
  beatDetectNoClip: '这条轨还没有音频片段，先放一段 BGM 再检测',
  beatGridClear: '清除节拍',
  beatGridCleared: '已清除节拍网格',
  beatGridHint: '分析这条轨的音频，得到 BPM 与第一拍位置（在本机分析，不联网）；拍点参与手柄吸附，手打的情绪切点不受影响',
  preflightRun: '导出前检查',
  preflightRunning: '检查中…',
  preflightHint: '先看结构能不能导，再扫一遍素材：黑屏、长时间静音、音频削波。质检要解码素材，只在点按钮时跑。',
  preflightFailed: '导出前检查失败',
  preflightQcNone: '没发现黑屏、长静音或削波',
  preflightJump: '把播放头跳到这个问题',
  colorApplyEpisode: '套用到整集',
  colorApplyEpisodeHint: '把当前片段的调色写到本集所有视频片段（字幕/音频轨不动）',
  colorClearEpisode: '清除整集调色',
  colorClearEpisodeHint: '移除本集所有视频片段的调色',
  colorApplyConfirm: '会覆盖 {n} 个片段已有的调色，确认套用？',
  colorClearConfirm: '将清除 {n} 个片段的调色，确认？',
  colorApplyConfirmGo: '仍然套用',
  colorApplyDone: '已套用到 {n} 个片段',
  colorClearDone: '已清除 {n} 个片段的调色',
  colorApplyNone: '整集没有需要套用的视频片段',
  colorClearNone: '整集没有片段设过调色',
  colorSkipped: '{n} 条字幕/音频片段未动',
  colorUndoHint: '整集调色已改',
  voiceEnhance: '人声增强',
  voiceEnhanceHint: '旁白 / 对白轨一键处理：高通 + 降噪 + 齿音抑制 + 3kHz 提升 + 压缩，参数全部内置',
  voiceEnhanceOff: '关',
  voiceEnhanceClean: '轻',
  voiceEnhanceStrong: '强',
  normalizeLoudness: '响度归一化',
  transitionFade: '淡入',
  transitionWipeleft: '左擦除',
  transitionCircleopen: '圆形展开',
  subtitlesBatch: '批量字幕',
  subtitlesBatchPlaceholder: '粘贴一段台词——自动按句切分成字幕',
  subtitlesApply: '铺字幕',
  templateMarket: '模板市场',
  templateMarketEmpty: '选一个模板来搭好工作流骨架',
  templateDramaSeries: '漫剧/连续剧（单集）',
  paneDiagnostics: '诊断',
  diagOutputs: '输出占用',
  diagRenders: '渲染',
  diagRenderP50: 'p50',
  diagRenderP90: 'p90',
  diagRenderFinished: '完成',
  diagRenderFailed: '失败',
  diagErrors: '最近错误',
  diagErrorsNone: '暂无错误记录',
  diagRefresh: '刷新',
  integrityCheck: '数据完整性',
  integrityRun: '运行巡检',
  integrityRunning: '巡检中…',
  integrityHealthy: '未发现问题',
  integritySummary: '共 {total} 项：{dangling} 悬空引用 · {orphans} 孤儿记录',
  integrityHint: '只读巡检：只报告断链，不会自动修复。',

  generateRefsPreviewHint: '点击缩略图或文件名，在预览里看这张图',
  modelDetails: '模型详情',
  defaultsFollow: '跟随默认',
  defaultSeriesName: '三视剧集',
  createTabImage: '生图',
  createTabVideo: '生视频',
  refPickerSearch: '按名称搜索',
  refPickerAssets: '素材库',
  refPickerResources: '剧集资源',
  refPickerEmpty: '还没有可选的图片',
  refPickerAdded: '已加入',
  videoFirstFrame: '首帧',
  videoFirstFramePick: '选择首帧',
  generateRefsFull: '最多 8 张参考图',

  generateElapsed: '后台生成中，获取结果中 · {sec}s',
  generateProgress: '生成与获取进度',

  videoLastFrame: '尾帧图',
  videoReferenceVideo: '参考视频',
  videoRealPerson: '参考视频含真人出镜',
  videoEditPending: '尾帧/参考视频会随本次请求一起发送。',

  resourceLibraries: '物料分栏',
  resourceTabOther: '更多类型',
  resourceFilterPlaceholder: '按名称/备注筛选',

  clipSplit: '在播放头分割',
  clipSplitOutsideHint: '播放头不在这个片段内',
  clipInspectorEmpty: '添加片段后即可编辑参数',
  clipInspectorFallback: '未选中 · 当前展示第 1 段',

  templateQuickGroup: '快速上手',
  templateFullGroup: '完整链路',
  templateQuickImageHint: '一句话 → 首帧图（2 节点）',
  templateQuickVideoHint: '一句话 → 首帧图 → 5 秒视频（3 节点）',
  templateStoryboardHint: '创意 → 文案 → 分镜 → 首帧图（4 节点）',
  templateCoverHint: '一句话 → 竖版封面图（2 节点）',

  assetSelect: '选择素材',
  assetSelectedCount: '已选 {n}',
  bulkRemove: '批量删除',
  bulkReference: '批量引用',
  bulkClear: '清除选择',
  bulkRemoveDone: '已删除 {n} 个素材',
  bulkRemoveSkipped: '{n} 个跳过',
  bulkForceRemove: '仍要删除选中',
  bulkReferenceDone: '已引用 {n} 张到生成表单',
  bulkReferenceNone: '选中的没有图片素材',

  resourceRefsManage: '管理参考图',
  resourceRefsEditorTitle: '「{name}」的参考图',
  resourceRefsAdd: '挂选中素材',
  resourceRefsRemove: '移除参考图',
  resourceRefsClear: '清空参考图',
  resourceRefsFull: '一个资源最多 6 张参考图',
  resourceRefsCount: '{n} 张参考图',
  resourceRefsDuplicate: '该素材已挂在这个资源上',
  resourceAttachSelected: '把选中素材挂到这个资源',
  resourceRefsNone: '还没有参考图',

  // ---- B-9 融合生图（G3，依赖 A-4 media/compose） ----

  // ---- 提示词带入（提取提示词页与分镜镜头共用） ----
  promptApplyDone: '已带入提示词框',
  healthSize: '体积排行',
  healthDupes: '重复素材',
  healthStats: '剧集统计',
  healthRun: '跑体检',
  healthRunning: '扫描中…',
  healthEmptyHint: '点按钮查看素材库体检报告。',
  healthSizeSummary: '总计',
  healthMedian: '中位数',
  healthUnused: '未使用',
  healthNoDupes: '没有重复素材。',
  healthReclaimable: '可回收',
  healthSuggestedKeep: '建议保留',
  healthNoProjects: '还没有剧集。',
  healthAssets: '素材',
  healthReferenced: '被引用',
  healthTimelines: '时间轴',
  regenerate: '重新生成',
  regenerateHint: '用相同模型再跑一次这条提示词。',
  regenerateNoPrompt: '这条任务没有可复用的提示词。',
  useAsReference: '用作参考图',
  useAsRefHint: '把这条产物放进快速生成的参考图槽位。',
  addToTimeline: '加入时间轴',
  addToTimelineHint: '把这段视频追加到当前剧集的时间轴。',
  addToTimelineDone: '已追加到时间轴。',
  noTimelinesHint: '当前剧集还没有时间轴。',
  segPreviewTitle: '逐段预览',
  segPreviewEmpty: '时间轴上还没有视频片段。',
  segPlay: '播放',
  segPause: '暂停',
  segReplay: '重播',
  segTotal: '总长',
  segJump: '跳到第',
  storyboardScriptPlaceholder: '把剧本粘贴或输入到这里——按句组拆成镜头…',
  storyboardPlanning: '拆解中…',
  storyboardNeedsScript: '剧本是空的——至少需要一句话。',
  storyboardNeedsProject: '先创建或选择一个剧集。',
  storyboardPlanFailed: '分镜拆解失败',
  storyboardPlanDone: '已拆出 {n} 个镜头。',
  storyboardAddShot: '添加镜头',
  storyboardRemoveShot: '删除镜头',
  storyboardImagePromptLabel: '分镜提示词',
  storyboardEmptyPrompt: '这一镜还没有分镜提示词——先写一个。',
  paneExports: '导出历史',
  panePublish: '发布',
  deskHeroReady: '可发布',
  deskHeroBlocked: '{n} 项阻断',
  deskHeroAttention: '{n} 项待确认',
  deskGroupPlatform: '平台与规格',
  deskGroupCopy: '标题、描述与话题',
  deskGroupCover: '封面取帧',
  deskGroupOutputs: '出口与定时',
  deskGroupTargets: '多平台目标',
  deskGroupDeliverables: '预计交付文件与平台字段',
  deskGotoVideoTrack: '去视频轨添加片段',
  deskGotoPublishConfig: '去发布配置',
  deskConfig: '发布配置',
  deskChecks: '发布前检查',
  deskExecute: '发布执行',
  deskRecords: '发布记录',
  deskCoverAt: '封面取帧（毫秒）',
  deskUsePlayhead: '用播放头',
  deskCoverCandidates: '候选帧',
  deskCoverApproximate: '候选帧按素材推算，最终封面以导出成片为准。',
  deskCoverUnavailable: '候选帧暂不可用，请手动输入时间码。',
  deskCoverCrop: '封面 {ratio}，安全区之外的边缘会被裁掉。',
  deskExits: '发布出口',
  deskExitLocal: '本地成片',
  deskExitPackage: '平台就绪包',
  deskExitCloud: '云端成片库',
  deskExitReview: '审片链接',
  deskPlannedAt: '计划发布时间（仅本地提醒）',
  deskTimingHint: '平台官方定时窗口：{hint}',
  deskReadiness: '平台上传字段与规格',
  deskReadinessNote: '平台没有个人发布 API。可用「一键发布」自动上传回填；也可打开创作页并复制文案，或在对话里交给助手预填。代点发表需选「允许助手代点发布」并勾选确认。',
  deskCopy: '复制文案',
  deskCopyDone: '文案已复制到剪贴板',
  deskCopyFailed: '剪贴板不可用，请手动复制就绪包里的「文案.txt」',
  deskOpenStudio: '打开创作页并复制文案',
  deskOpenStudioFailed: '创作页唤起失败：{reason}',
  deskRun: '生成就绪包',
  deskRunRemote: '开始发布',
  deskRunStarting: '生成中…',
  deskRunProgressLabel: '生成就绪包进度',
  deskRunFailed: '发布执行失败',
  deskRunDone: '就绪包已生成，请在创作页核对后发布',
  deskRunDoneRemote: '发布步骤已跑完，请打开链接或创作页完成发布',
  deskRunPartial: '已完成但有步骤失败，详见下方',
  deskRenderFailed: '渲染失败',
  deskRecordSaveFailed: '发布记录写入失败，渲染照常继续',
  deskPackageMissing: '就绪包已写，但有 {n} 个引用文件缺失',
  deskPackageFailed: '就绪包整理失败',
  deskOpenFolder: '打开文件夹',
  deskRemoveRecord: '删除记录',
  deskCheckBlocked: '阻断',
  deskCheckLimit: '平台规格',
  deskCheckSuggestion: '建议',
  deskCheckReviewGate: '审片提醒',
  deskChecksOk: '检查全部通过',
  deskStale: '当前时间轴已改动，本条是旧版本快照；重跑会按新版本出片',
  deskEmptyRecords: '还没有发布记录',
  deskRefresh: '刷新',
  deskCopySuggestion: '采纳建议',
  deskSteps: '步骤',
  deskStepPending: '待执行',
  deskStepRunning: '执行中',
  deskStepBlocked: '已阻止',
  deskStepSucceeded: '成功',
  deskStepFailed: '失败',
  deskStepSkipped: '已跳过',
  deskFieldFilled: '已填',
  deskFieldMissing: '待填',
  deskFieldToRender: '待渲染',
  deskReuseExisting: '已有就绪包，直接复用；重跑才会重新整理',
  deskReuseCloud: '云端已有该成片，直接复用既有条目',
  deskReuseReview: '已有审片链接，直接复用',
  deskDedupeHit: '上次已把同一版发布到该平台（{time}），仍要再发吗？',
  deskDismiss: '知道了',
  deskCancel: '取消',
  deskCancelDone: '已请求取消渲染',
  deskCancelUploadNote: '已提交的上传不会中断，会跑完后落账',
  deskRerun: '单步重跑',
  deskRerunOverwrite: '确认覆盖并重跑',
  deskStepElapsed: '{n}秒',
  deskStepRunningElapsed: '已用 {n}秒',
  deskStepNameRender: '渲染主成片',
  deskStepNamePackage: '就绪包整理',
  deskStepNameReview: '审片链接',
  deskStepNameCloud: '云端成片库',
  deskStepNameSlices: '多比例切片',
  deskFailureRender: '渲染',
  deskFailureFile: '文件',
  deskFailureNetwork: '网络',
  deskFailureAuth: '登录',
  deskFailureCloudConflict: '云端冲突',
  deskFailureReview: '审片',
  deskFailureUnknown: '其他',
  deskRecordSteps: '查看步骤 / 重跑',
  deskOpenCloud: '打开云端成片库',
  deskCopyCloud: '复制云端链接',
  deskOpenReview: '打开审片',
  deskCopyReview: '复制审片链接',
  deskPlannedDue: '计划时间已到（仅本地提醒，不会自动发布）；可用「一键发布」或到创作页手动发布',
  deskComplianceIgnore: '判为误报忽略',
  deskComplianceNote: '本地敏感词提示 v{version}：命中只提醒、可判为误报忽略，不阻断发布；是否违规以平台审核为准。',
  deskComplianceLexicon: '查看内置词表与修改方式',
  deskComplianceLexiconEdit: '在插件源码 src/workbench/publish-desk.ts 的 DEFAULT_COMPLIANCE_LEXICON 中增删词条，bump COMPLIANCE_LEXICON_VERSION 后重新构建插件即可生效。',
  deskApproval: '发布前确认单',
  deskApprovalNote: '仅本地确认单：把确认人、时间与未解决审片评论数如实写进发布记录；不阻断发布，也不调用服务端审批。',
  deskApprovalSummary: '{reviewer} 于 {time} 确认；未解决审片评论 {pending} 条',
  deskApprovalAnonymous: '未署名',
  deskApprovalReviewerPlaceholder: '确认人（选填）',
  deskApprovalNotePlaceholder: '确认备注（选填）',
  deskApprovalSave: '记录确认单',
  deskApprovalNeedRecord: '先生成一次发布记录，再记录确认单',
  deskApprovalSaved: '确认单已写入发布记录',
  deskExportCsv: '导出 CSV',
  deskExportJson: '导出 JSON',
  deskPostCard: '作品链接 / 账号别名 / 手动数据',
  deskPostUrlPlaceholder: '平台作品链接',
  deskPostAliasPlaceholder: '账号别名（仅本地标签）',
  deskMetricViews: '播放量',
  deskMetricLikes: '点赞',
  deskMetricComments: '评论',
  deskPostNotePlaceholder: '作品备注（选填）',
  deskPostSave: '保存台账',
  deskPostSaved: '作品链接与数据已写入发布记录',
  deskOpenPost: '打开作品',
  deskAssistNoService: '当前应用未提供浏览器辅助服务（仅影响对话里交给助手预填；一键发布走专用浏览器，不受影响）。',
  deskAssistNoProvider: '未检测到浏览器工具插件（仅影响对话里交给助手预填；一键发布走 9223 端口的专用浏览器，不受影响）。',
  deskAssistReady: '已检测到浏览器工具：{provider}（供对话里交给助手预填）；一键发布走 9223 端口的专用浏览器。',
  deskAssistRecheck: '重新检测',
  deskAssistGuide: '查看安装指引',
  deskAssistCopyGuide: '复制指引',
  deskAssistUsage: '这里控制一键发布的行为：选「仅预填」会填好文案并停在发表按钮前；要代点发表须选「允许助手代点发布」并勾选下方确认。请先在调试浏览器里登录目标平台。',
  deskAssistModePrefill: '仅预填到发布前（默认）',
  deskAssistModeAuto: '允许助手代点发布',
  deskAssistAutoBlocked: '仅预填到发布前，需本人确认后手动发布',
  deskOneClick: '一键发布',
  deskOneClickRunning: '正在通过专用浏览器发布…',
  deskOneClickDone: '已发布成功',
  deskOneClickAwait: '已停在发布前，请在专用浏览器窗口核对',
  deskOneClickFail: '一键发布失败',
  deskOneClickNeedAuth: '要代点发表，请先在「发布执行」选「允许助手代点发布」并勾选确认；选「仅预填」则会停在发表按钮前',
  deskOneClickNeedPackage: '请先点击「生成就绪包」，再点一键发布',
  deskOneClickCdpOff: '专用浏览器 CDP 未连接：请以 --remote-debugging-port=9223 启动 Edge 并登录平台',
  deskOneClickPostUrl: '作品链接',
  deskOneClickStop: '停止发布',
  deskOneClickStopping: '正在停止，不会点击「发表」按钮',
  deskOneClickStopped: '已停止一键发布，已停在发布前',
  deskOneClickProgressLabel: '一键发布进度',
  deskOneClickStage: '当前阶段：{stage}',
  deskOneClickPhasePrepare: '准备上传副本',
  deskOneClickPhaseAttach: '连接专用浏览器',
  deskOneClickPhasePage: '打开创作页',
  deskOneClickPhaseOpenUpload: '打开上传窗口',
  deskOneClickPhaseUpload: '上传视频',
  deskOneClickPhaseUploadVerify: '等待上传完成与表单就绪',
  deskOneClickPhaseTitle: '回填标题并读回校验',
  deskOneClickPhaseDescription: '回填简介并读回校验',
  deskOneClickPhaseTags: '添加话题',
  deskOneClickPhaseDeclaration: '选择创作声明',
  deskOneClickPhasePublish: '点击发布',
  deskOneClickPhaseVerify: '核对发布结果与作品链接',
  deskOneClickPhaseCancel: '正在停止',
  deskOneClickLoginTip: '发布前请先在浏览器登录所有要发布的平台',
  deskClose: '关闭',
  deskAssistConfirmLabel: '我了解：勾选后「一键发布」会直接点击发表按钮；发表前可随时点「停止发布」中止',
  deskTabHint: '与时间轴精剪共享发布平台、导出预设与草稿',
  deskBatchTargets: '多平台目标（母版 + 逐平台覆盖）',
  deskBatchEditTarget: '编辑该平台覆盖 / 回退母版',
  deskBatchRemoveTarget: '从批次移除 {name}',
  deskBatchAddTarget: '+ 添加目标平台',
  deskBatchUseMaster: '沿用母版文案与封面',
  deskBatchOverrideTitle: '该平台专属标题',
  deskBatchOverrideDescription: '该平台专属描述',
  deskBatchOverrideTags: '该平台专属话题',
  deskBatchResetMaster: '回退母版',
  deskBatchRun: '按 {n} 个平台分别生成',
  deskBatchCancel: '取消剩余',
  deskBatchStatusPending: '排队中',
  deskBatchStatusRunning: '生成中',
  deskBatchStatusSucceeded: '已完成',
  deskBatchStatusFailed: '失败',
  deskBatchStatusSkipped: '已跳过',
  deskBatchNoTargets: '没有可用的目标平台',
  deskBatchBlocked: '被发布前检查阻断',
  deskBatchAllSkipped: '所有目标平台均被阻断，未提交任何任务',
  deskBatchDone: '多平台批次已结束，逐平台查看结果',
  deskBatchCancelled: '已取消批次；已提交的上传可能仍会跑完',
  deskAutoRetryLabel: '网络波动时自动重试云端上传与就绪包（最多 2 次）',
  deskAutoRetryNotice: '网络波动，自动重试第 {n}/2 次…',
  deskWorksRun: '为本项目的多条时间轴批量生成就绪包',
  deskWorksEmpty: '没有视频片段，已跳过',
  deskWorksNoPlatform: '草稿未选发布平台，已跳过',
  deskWorksNone: '没有可批量生成的时间轴：全为空或未选平台',
  deskWorksDone: '多作品就绪包已结束，逐条查看结果',
  deskWorksFailed: '多作品批量就绪包失败',
  exportsHint: '每一次导出尝试都在这里，新的在前；失败的保留原因，可直接重试。点产物文件名可在文件管理器中定位它，点「播放」就地看片。',
  exportsEmpty: '还没有导出记录——渲染一条时间轴后就会出现在这里。',
  exportsFilterAll: '全部剧集',
  exportsNeedTimeline: '先到「时间轴」放片段，再来导出',
  exportsFilterProject: '按剧集筛选',
  exportsRefresh: '刷新',
  exportsOutput: '产物',
  exportsElapsed: '耗时',
  exportsError: '失败原因',
  exportsRetry: '重试导出',
  exportsRetryDone: '已为 {name} 重新开始导出。',
  exportsRetryFailed: '重试失败',
  exportsPlay: '播放',
  exportsReveal: '在文件夹中显示',
  exportsRevealFailed: '打不开文件管理器：{reason}',
  exportsCount: '{n} 条记录',
  exportsFailedNote: '导出失败',
  exportsCancelledNote: '导出已取消',
  railExports: '导出历史',
  railHelp: '帮助',
  helpTitle: '帮助',
  helpModes: '模式说明',
  helpModeQuick: '快速创作——就在这里生成图片或视频，可带多张参考图。',
  helpModeWorkflow: '工作流——在画布上串起 剧本→分镜→生图→视频→导出。',
  helpModeTimeline: '时间轴——组装片段、字幕与音轨，然后导出成片。',
  helpModeScript: '剧本生成——剧本 → 集 → 分段 → 分镜 → 出图/出视频 → 导进画布；',
  helpContactTitle: '联系方式',
  helpContactOrg: '北京培基启智科技有限公司',
  helpContactWechat: '微信：i-hero，加好友然后拉你入群',
  helpVersionTitle: '版本',
  helpVersionUnknown: '未连接应用',
  helpUpdateCheck: '检查更新',
  helpUpdateChecking: '正在检查…',
  helpUpdateAvailable: '发现新版本',
  helpUpdateNow: '去更新',
  helpUpdateHint: '更新会打开「插件」页；更新完成后刷新页面生效',
  helpUpdateLatest: '已是最新版本',
  helpUpdateFailed: '暂时无法检查更新',
  helpUpdateManual: '请打开左侧「插件」页，找到 dsh-image-video 后更新',
  updateChip: '新版',
  helpClose: '关闭',
  exampleProject: '示例剧集',
  exampleProjectDone: '示例剧集已建好——去画布试试「快速图片」模板。',
  // ---- B-20 分镜合并：文本模型拆解 / 文件导入 / 局部重拆 / 导出落库 ----
  pipelineTextModel: '剧本模型',
  pipelineTextModelHint: '一句话创意由模型扩写成剧本，并推荐三级数量；模型调用失败时改用内置规则。',
  pipelineTextModelMissing: '当前没有可用的文本模型——本次按内置规则拆分镜。',
  pipelineImportScript: '导入本地文件',
  pipelineScriptChars: '全文 {chars} 字',
  pipelineImportScriptHint: '可一次选多个 txt / md / docx / pdf 剧本',
  pipelineImporting: '导入中…',
  pipelineImportedLabel: '已引用文件：',
  pipelineImportRemove: '移除',
  pipelineImportFailedShort: '解析失败',
  pipelineImportDone: '已导入 {name}',
  pipelineImportFailed: '剧本文件导入失败',
  pipelineSkill: '技能',
  pipelineSkillHint: '可多次选择导演技能：每选一次就往剧本里追加一个技能标记，删掉标记即取消',
  pipelineSkillMissing: '技能库里没有导演技能——提示词按内置规则生成。',
  planEpisodeUnit: '集',
  planSegmentUnit: '段',
  timelineClipDeleted: '已删除片段',
  timelineUndo: '撤销',
  timelineCutSubtitle: '删这句',
  timelineCutHint: '删掉这句字幕覆盖的时间区间，三条轨一起合拢',
  timelineCutDone: '已删除 {ms}ms 并合拢',
  timelineCutNothing: '这段区间里没有内容，时间轴未改动',
  timelineRangeCut: '已删掉一段并合拢',
  tlAuxTools: '辅助工具',
  segPreviewRole: '顺序预览·独立播放，不影响播放头',
  clipInspectorAdvanced: '更多参数',
  segmentAdvanced: '高级设置',
  segmentShotUnit: '镜',
  scriptSettings: '生成设置',
  episodeMore: '更多操作',
  episodeSyncConfirmTitle: '同步本集到画布？',
  episodeSyncConfirmBody: '当前工作流画布会被重建，操作可撤销。',
  episodeSyncUndo: '撤销同步',
  episodeSyncDone: '已同步到工作流',
  // ---- 首次启动演示数据 ----
  demoBanner: '演示数据已载入 · 剧本、分镜、画布、时间轴都可编辑、可生成、可导出',
  demoBannerMissing: '想看完整演示？载入一支 30 秒短片的全部数据',
  demoClear: '清除演示',
  demoReload: '载入演示',
  demoLoaded: '演示已载入——剧本、分镜、画布和时间轴都已就绪',
  demoCleared: '演示数据已清除，你自己的剧集不受影响',
  demoFailed: '演示加载失败',
  demoBannerDismiss: '不再显示这条提示',
  demoBannerRestore: '重新显示演示提示',
  helpDemoTitle: '演示数据',
  pipelineGenerateCancel: '取消',
  pipelineGenerateCancelled: '已取消生成',
  shotViewCard: '卡片',
  shotViewTable: '表格',
  shotFieldShotSize: '景别',
  shotFieldAngle: '机位角度',
  shotFieldLighting: '光照氛围',
  shotFieldDialogue: '对白/旁白',
  shotFieldSpeaker: '说话人',
  shotFieldSound: '音效',
  shotFieldCamera: '运镜',
  shotFieldBlocking: '角色站位',
  shotFieldTrajectory: '角色轨迹',
  shotBlockingPresets: '站位短语',
  shotAnglePresets: '机位角度短语',
  shotLensPresets: '镜头语言短语',
  shotApplyFields: '应用到本段所有镜头',
  shotApplyFieldsHint: '把本镜的景别 / 机位角度 / 光照 / 运镜 / 站位 / 轨迹复制到本段每一镜（最终提示词同步重算）。',
  shotFieldFinalPrompt: '最终提示词',
  shotComposePrompt: '合成最终提示词',
  shotComposeDone: '最终提示词已合成',
  shotFramesLabel: '逐秒关键帧',
  shotFramesTextModel: '逐秒提示词文本模型',
  shotGenerateFrames: '生成逐秒提示词',
  shotFramesHint: '只生成提示词：拆镜时先按真实画面句出帧，不填「延续上一秒」占位；画面句数少于镜头秒数的镜头，生成时会自动走文本模型按秒补齐（结合节拍、对白、音效、运镜，会消耗 token），单镜失败则保留真实画面帧、不填占位，也可点「生成逐秒提示词」单独重算。上面的「条数/秒数」如实反映当前帧数，镜头秒数以分镜为准；图片留空由你或下游工作流决定；手改过的秒数会保留。',
  shotFramesEmpty: '还没有逐秒关键帧',
  shotFramesGenerated: '逐秒提示词已生成',
  shotFramesFailed: '逐秒提示词生成失败',
  shotCopyPrompt: '复制',
  shotCopyDone: '已复制到剪贴板',
  shotCopyFailed: '剪贴板不可用',
  shotTableActions: '操作',
  diagOutputFiles: '{n} 个文件',
  diagOutputReferenced: '{n} 个已被使用',
  diagRendersState: '{running} 运行中 · {queued} 排队中',
  ffmpegUnavailable: 'ffmpeg 不可用',
  healthScannedFiles: '已扫描 {hashed} 个 · 跳过 {skipped} 个',
  healthTopShare: '前 {top} 项 / 共 {total} 项 · 占 {percent}%',
  canvasIssueCount: '{n} 项问题',
  canvasPlannedCount: '{n} 项提醒',
  canvasIssuesMore: '还有 {n} 条，展开全部',
  canvasIssuesCollapse: '收起',
  canvasImportMapped: '映射 {n} 类节点',
  skillVisibilityOfficial: '公开',
  skillVisibilityTeam: '团队可见',
  skillVisibilityPrivate: '仅自己可见',
  skillCloudWorkflowSummary: '{name}：{nodes} 节点 / {edges} 连线',
  assetKindImage: '图片',
  assetKindVideo: '视频',
  assetKindAudio: '音频',
  modelCardPerSec: '（¥{price}/秒）',
  removeImpactUnits: '{episodes} 集 / {shots} 镜',
  reviewShareMeta: '{shots} 镜 · {notes} 条评论',
  reviewNotesRejectedMore: '…（共 {n} 条）',
  workbenchLocaleCode: 'zh',
}

/**
 * 内置提示词辅助 skill 的 `name` 是英文 slug（提示词文案在 `description` 里）。
 * 下拉原本直接渲染 `name`，中文界面因此显示英文。这里按 slug 取本地化功能名；
 * 技能库里的制作/云端 skill 的 `name` 本就是用户命名的展示名，原样返回。
 */
const BUILTIN_PROMPT_SKILL_LABELS: Readonly<Record<string, WorkbenchLocaleKey>> = {
  'prompt-expand': 'promptSkillExpand',
  'prompt-optimize': 'promptSkillOptimize',
  'prompt-visualize': 'promptSkillVisualize',
  'video-prompt-assist': 'promptSkillVideoAssist',
}

export function promptSkillLabel(name: string, t: (key: WorkbenchLocaleKey) => string): string {
  const key = BUILTIN_PROMPT_SKILL_LABELS[name]
  return key === undefined ? name : t(key)
}

/** 字幕位置枚举的本地化展示名；`value` 仍是内部枚举。 */
const SUBTITLE_POSITION_LABELS: Readonly<Record<string, WorkbenchLocaleKey>> = {
  top: 'stylePositionTop',
  middle: 'stylePositionMiddle',
  bottom: 'stylePositionBottom',
  'bottom-safe': 'stylePositionBottomSafe',
}

export function subtitlePositionLabel(position: string, t: (key: WorkbenchLocaleKey) => string): string {
  const key = SUBTITLE_POSITION_LABELS[position]
  return key === undefined ? position : t(key)
}

/** 分镜版本的生成类型（内部是 image / video）的本地化展示名。 */
export function shotTakeKindLabel(kind: string, t: (key: WorkbenchLocaleKey) => string): string {
  return kind === 'image' ? t('shotTakeImage') : kind === 'video' ? t('shotTakeVideo') : kind
}
