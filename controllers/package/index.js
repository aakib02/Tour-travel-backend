import { createPackageRecord, updatePackageRecord, fail } from "../../services/packageService.js";
import { escapeSearch } from "../../utils/search.js";
import mongoose from "mongoose";

import Package from "../../models/package/index.js";

import {
  HTTP_STATUS_CODES,
  RESPONSE_MESSAGES,
} from "../../helpers/response.js";

import {
  sendResponse,
  sendError,
} from "../../helpers/responseHelper.js";


// ================================================================
// CREATE PACKAGE
// ================================================================

export const createPackage = async (req, res, next) => {
  try {
    const result = await createPackageRecord(req.body, req.user.id, { idempotencyKey: req.get('Idempotency-Key'), dryRun: req.query.dryRun === 'true' });
    res.status(result.replayed ? 200 : 201).json({ message: result.replayed ? 'Package already created' : 'Package created', data: result.record });
  } catch (error) { next(error); }
};

export const getPackages = async (
  req,
  res
) => {

  try {

    const {

      id,

      page = 1,
      limit = 12,

      search,

      packageType,

      theme,

      themes,

      region,
      regions,

      countryId,
      country,

      stateId,
      state,

      cityId,
      city,

      attractionId,
      activityId,

      minDays,
      maxDays,

      days,

      minNights,
      maxNights,

      difficulty,

      month,

      suitableMonth,

      minGroupSize,
      maxGroupSize,

      minRating,
      maxRating,

      isFeatured,
      isPopular,
      isBestSeller,
      isRecommended,

      status = "published",

      isActive = "true",

      startCityId,
      endCityId,

      mealPlan,

      transportIncluded,

      airportPickup,
      airportDrop,

      railwayPickup,
      railwayDrop,

      intercityTransfer,
      localSightseeing,

      sortBy = "sortOrder",
      sortOrder = "asc",

    } = { ...req.query, id: req.params.id || req.query.id };


    // ============================================================
    // GET SINGLE PACKAGE
    // ============================================================

    const slug = req.params.slug || req.query.slug;
    if (id || slug) {

      if (
        id && !mongoose.Types.ObjectId.isValid(id)
      ) {

        return sendError(
          res,
          HTTP_STATUS_CODES.BAD_REQUEST,
          RESPONSE_MESSAGES.PACKAGE.INVALID_ID
        );
      }


      const singleFilter = id ? { _id: id } : { slug: String(slug).trim().toLowerCase() };
      if (isActive !== "all") {
        singleFilter.isActive = isActive === "true";
      }

      const packageData =
        await Package.findOne(singleFilter)
          .populate(
            "countries",
            "name slug code"
          )
          .populate(
            "states",
            "name slug code region"
          )
          .populate(
            "cities",
            "name slug"
          )
          .populate(
            "attractions",
            "name slug"
          )
          .populate(
            "activities",
            "name slug"
          )
          .populate(
            "startLocation.cityId",
            "name slug"
          )
          .populate(
            "endLocation.cityId",
            "name slug"
          )
          .populate(
            "itinerary.cityId",
            "name slug"
          )
          .populate({
            path: "itinerary.attractions",
            select: "name slug category rating heroImage shortDescription",
            populate: {
              path: "heroImage.mediaId",
              select: "name url secureUrl alt",
            },
          })
          .populate({
            path: "itinerary.activities",
            select: "name slug category duration rating heroImage shortDescription",
            populate: {
              path: "heroImage.mediaId",
              select: "name url secureUrl alt",
            },
          })
          .populate({
            path: "itinerary.hotel.hotelId",
            select: "name slug category starRating heroImage shortDescription address",
            populate: {
              path: "heroImage.mediaId",
              select: "name url secureUrl alt",
            },
          })
          .populate(
            "itinerary.transport.vehicleId",
            "name slug type seatingCapacity"
          )
          .populate({
            path: "accommodation.hotelId",
            select: "name slug category starRating heroImage shortDescription address",
            populate: {
              path: "heroImage.mediaId",
              select: "name url secureUrl alt",
            },
          })
          .populate(
            "transport.vehicles",
            "name slug type seatingCapacity"
          )
          .populate(
            "heroImage.mediaId",
            "name url secureUrl alt format width height"
          )
          .populate(
            "gallery.mediaId",
            "name url secureUrl alt format width height"
          )
          .lean();


      if (!packageData) {

        return sendError(
          res,
          HTTP_STATUS_CODES.NOT_FOUND,
          RESPONSE_MESSAGES.PACKAGE.NOT_FOUND
        );
      }


      return sendResponse(
        res,
        HTTP_STATUS_CODES.OK,
        RESPONSE_MESSAGES.PACKAGE.FETCHED_SINGLE,
        packageData
      );
    }


    // ============================================================
    // PAGINATION
    // ============================================================

    const currentPage =
      Math.max(
        Number(page) || 1,
        1
      );


    const perPage =
      Math.min(
        Math.max(
          Number(limit) || 12,
          1
        ),
        100
      );


    const skip =
      (currentPage - 1) *
      perPage;


    // ============================================================
    // BASE FILTER
    // ============================================================

    const filter = {};


    // ============================================================
    // ACTIVE
    // ============================================================

    if (
      isActive !== "all"
    ) {

      filter.isActive =
        isActive === "true";
    }


    // ============================================================
    // STATUS
    // ============================================================

    if (
      status &&
      status !== "all"
    ) {

      const allowedStatuses = [
        "draft",
        "published",
        "archived",
      ];


      if (
        !allowedStatuses.includes(
          status
        )
      ) {

        return sendError(
          res,
          HTTP_STATUS_CODES.BAD_REQUEST,
          "Invalid package status"
        );
      }


      filter.status =
        status;
    }


    // ============================================================
    // PACKAGE TYPE
    // ============================================================

    if (packageType) {

      const allowedTypes = [
        "fixed-departure",
        "private",
        "group",
        "customizable",
        "honeymoon",
        "family",
        "luxury",
      ];


      if (
        !allowedTypes.includes(
          packageType
        )
      ) {

        return sendError(
          res,
          HTTP_STATUS_CODES.BAD_REQUEST,
          "Invalid package type"
        );
      }


      filter.packageType =
        packageType;
    }


    // ============================================================
    // THEMES
    // ============================================================

    if (theme) {

      filter.themes =
        theme
          .trim()
          .toLowerCase();
    }


    if (themes) {

      const themeList =
        themes
          .split(",")
          .map(
            (item) =>
              item
                .trim()
                .toLowerCase()
          )
          .filter(Boolean);


      if (themeList.length) {

        filter.themes = {
          $all:
            themeList,
        };
      }
    }


    // ============================================================
    // REGION
    // ============================================================

    if (region) {

      filter.regions =
        region
          .trim()
          .toLowerCase();
    }


    if (regions) {

      const regionList =
        regions
          .split(",")
          .map(
            (item) =>
              item
                .trim()
                .toLowerCase()
          )
          .filter(Boolean);


      if (regionList.length) {

        filter.regions = {
          $in:
            regionList,
        };
      }
    }


    // ============================================================
    // COUNTRY
    // ============================================================

    if (countryId || country) {

      const value =
        countryId || country;


      if (
        !mongoose.Types.ObjectId.isValid(
          value
        )
      ) {

        return sendError(
          res,
          HTTP_STATUS_CODES.BAD_REQUEST,
          "Invalid country ID"
        );
      }


      filter.countries =
        value;
    }


    // ============================================================
    // STATE
    // ============================================================

    if (stateId || state) {

      const value =
        stateId || state;


      if (
        !mongoose.Types.ObjectId.isValid(
          value
        )
      ) {

        return sendError(
          res,
          HTTP_STATUS_CODES.BAD_REQUEST,
          "Invalid state ID"
        );
      }


      filter.states =
        value;
    }


    // ============================================================
    // CITY
    // ============================================================

    if (cityId || city) {

      const value =
        cityId || city;


      if (
        !mongoose.Types.ObjectId.isValid(
          value
        )
      ) {

        return sendError(
          res,
          HTTP_STATUS_CODES.BAD_REQUEST,
          "Invalid city ID"
        );
      }


      filter.cities =
        value;
    }


    // ============================================================
    // ATTRACTION
    // ============================================================

    if (attractionId) {

      if (
        !mongoose.Types.ObjectId.isValid(
          attractionId
        )
      ) {

        return sendError(
          res,
          HTTP_STATUS_CODES.BAD_REQUEST,
          "Invalid attraction ID"
        );
      }


      filter.attractions =
        attractionId;
    }


    // ============================================================
    // ACTIVITY
    // ============================================================

    if (activityId) {

      if (
        !mongoose.Types.ObjectId.isValid(
          activityId
        )
      ) {

        return sendError(
          res,
          HTTP_STATUS_CODES.BAD_REQUEST,
          "Invalid activity ID"
        );
      }


      filter.activities =
        activityId;
    }


    // ============================================================
    // START CITY
    // ============================================================

    if (startCityId) {

      if (
        !mongoose.Types.ObjectId.isValid(
          startCityId
        )
      ) {

        return sendError(
          res,
          HTTP_STATUS_CODES.BAD_REQUEST,
          "Invalid start city ID"
        );
      }


      filter[
        "startLocation.cityId"
      ] =
        startCityId;
    }


    // ============================================================
    // END CITY
    // ============================================================

    if (endCityId) {

      if (
        !mongoose.Types.ObjectId.isValid(
          endCityId
        )
      ) {

        return sendError(
          res,
          HTTP_STATUS_CODES.BAD_REQUEST,
          "Invalid end city ID"
        );
      }


      filter[
        "endLocation.cityId"
      ] =
        endCityId;
    }


    // ============================================================
    // EXACT DAYS
    // ============================================================

    if (days !== undefined) {

      const value =
        Number(days);


      if (
        Number.isNaN(value) ||
        value < 1
      ) {

        return sendError(
          res,
          HTTP_STATUS_CODES.BAD_REQUEST,
          "Invalid days"
        );
      }


      filter[
        "duration.days"
      ] =
        value;
    }


    // ============================================================
    // DAYS RANGE
    // ============================================================

    if (
      minDays !== undefined ||
      maxDays !== undefined
    ) {

      const daysFilter = {};


      if (
        minDays !== undefined
      ) {

        const value =
          Number(minDays);


        if (
          Number.isNaN(value) ||
          value < 1
        ) {

          return sendError(
            res,
            HTTP_STATUS_CODES.BAD_REQUEST,
            "Invalid minimum days"
          );
        }


        daysFilter.$gte =
          value;
      }


      if (
        maxDays !== undefined
      ) {

        const value =
          Number(maxDays);


        if (
          Number.isNaN(value) ||
          value < 1
        ) {

          return sendError(
            res,
            HTTP_STATUS_CODES.BAD_REQUEST,
            "Invalid maximum days"
          );
        }


        daysFilter.$lte =
          value;
      }


      if (
        daysFilter.$gte !== undefined &&
        daysFilter.$lte !== undefined &&
        daysFilter.$gte >
          daysFilter.$lte
      ) {

        return sendError(
          res,
          HTTP_STATUS_CODES.BAD_REQUEST,
          "Minimum days cannot be greater than maximum days"
        );
      }


      filter[
        "duration.days"
      ] =
        daysFilter;
    }


    // ============================================================
    // NIGHTS RANGE
    // ============================================================

    if (
      minNights !== undefined ||
      maxNights !== undefined
    ) {

      const nightsFilter = {};


      if (
        minNights !== undefined
      ) {

        const value =
          Number(minNights);


        if (
          Number.isNaN(value) ||
          value < 0
        ) {

          return sendError(
            res,
            HTTP_STATUS_CODES.BAD_REQUEST,
            "Invalid minimum nights"
          );
        }


        nightsFilter.$gte =
          value;
      }


      if (
        maxNights !== undefined
      ) {

        const value =
          Number(maxNights);


        if (
          Number.isNaN(value) ||
          value < 0
        ) {

          return sendError(
            res,
            HTTP_STATUS_CODES.BAD_REQUEST,
            "Invalid maximum nights"
          );
        }


        nightsFilter.$lte =
          value;
      }


      filter[
        "duration.nights"
      ] =
        nightsFilter;
    }


    // ============================================================
    // DIFFICULTY
    // ============================================================

    if (difficulty) {

      const allowedDifficulty = [
        "easy",
        "moderate",
        "challenging",
        "difficult",
      ];


      if (
        !allowedDifficulty.includes(
          difficulty
        )
      ) {

        return sendError(
          res,
          HTTP_STATUS_CODES.BAD_REQUEST,
          "Invalid package difficulty"
        );
      }


      filter.difficulty =
        difficulty;
    }


    // ============================================================
    // MONTH
    // ============================================================

    if (
      month !== undefined ||
      suitableMonth !== undefined
    ) {

      const monthValue =
        Number(
          month ||
          suitableMonth
        );


      if (
        Number.isNaN(
          monthValue
        ) ||
        monthValue < 1 ||
        monthValue > 12
      ) {

        return sendError(
          res,
          HTTP_STATUS_CODES.BAD_REQUEST,
          "Month must be between 1 and 12"
        );
      }


      filter.suitableMonths =
        monthValue;
    }


    // ============================================================
    // GROUP SIZE
    // ============================================================

    if (
      minGroupSize !== undefined
    ) {

      const value =
        Number(minGroupSize);


      if (
        Number.isNaN(value) ||
        value < 1
      ) {

        return sendError(
          res,
          HTTP_STATUS_CODES.BAD_REQUEST,
          "Invalid minimum group size"
        );
      }


      filter[
        "groupSize.min"
      ] = {
        $gte: value,
      };
    }


    if (
      maxGroupSize !== undefined
    ) {

      const value =
        Number(maxGroupSize);


      if (
        Number.isNaN(value) ||
        value < 1
      ) {

        return sendError(
          res,
          HTTP_STATUS_CODES.BAD_REQUEST,
          "Invalid maximum group size"
        );
      }


      filter[
        "groupSize.max"
      ] = {
        $lte: value,
      };
    }


    // ============================================================
    // RATING
    // ============================================================

    if (
      minRating !== undefined ||
      maxRating !== undefined
    ) {

      const ratingFilter = {};


      if (
        minRating !== undefined
      ) {

        const value =
          Number(minRating);


        if (
          Number.isNaN(value) ||
          value < 0 ||
          value > 5
        ) {

          return sendError(
            res,
            HTTP_STATUS_CODES.BAD_REQUEST,
            "Invalid minimum rating"
          );
        }


        ratingFilter.$gte =
          value;
      }


      if (
        maxRating !== undefined
      ) {

        const value =
          Number(maxRating);


        if (
          Number.isNaN(value) ||
          value < 0 ||
          value > 5
        ) {

          return sendError(
            res,
            HTTP_STATUS_CODES.BAD_REQUEST,
            "Invalid maximum rating"
          );
        }


        ratingFilter.$lte =
          value;
      }


      filter[
        "rating.average"
      ] =
        ratingFilter;
    }


    // ============================================================
    // MEAL PLAN
    // ============================================================

    if (mealPlan) {

      const allowedMealPlans = [
        "room_only",
        "breakfast",
        "half_board",
        "full_board",
        "all_inclusive",
      ];


      if (
        !allowedMealPlans.includes(
          mealPlan
        )
      ) {

        return sendError(
          res,
          HTTP_STATUS_CODES.BAD_REQUEST,
          "Invalid meal plan"
        );
      }


      filter[
        "accommodation.mealPlan"
      ] =
        mealPlan;
    }


    // ============================================================
    // TRANSPORT FILTERS
    // ============================================================

    const transportBooleanFilters = [
      {
        query:
          "transportIncluded",
        field:
          "transport.included",
      },

      {
        query:
          "airportPickup",
        field:
          "transport.airportPickup",
      },

      {
        query:
          "airportDrop",
        field:
          "transport.airportDrop",
      },

      {
        query:
          "railwayPickup",
        field:
          "transport.railwayPickup",
      },

      {
        query:
          "railwayDrop",
        field:
          "transport.railwayDrop",
      },

      {
        query:
          "intercityTransfer",
        field:
          "transport.intercityTransfer",
      },

      {
        query:
          "localSightseeing",
        field:
          "transport.localSightseeing",
      },
    ];


    for (
      const item of
      transportBooleanFilters
    ) {

      if (
        req.query[
          item.query
        ] !== undefined
      ) {

        filter[item.field] =
          req.query[
            item.query
          ] === "true";
      }
    }


    // ============================================================
    // DISCOVERY FILTERS
    // ============================================================

    const discoveryFilters = [
      "isFeatured",
      "isPopular",
      "isBestSeller",
      "isRecommended",
    ];


    for (
      const field of
      discoveryFilters
    ) {

      if (
        req.query[field] !==
        undefined
      ) {

        filter[field] =
          req.query[field] ===
          "true";
      }
    }


    // ============================================================
    // SEARCH
    // ============================================================

    if (search?.trim()) {

      const searchRegex =
        new RegExp(
          escapeSearch(search),
          "i"
        );


      filter.$or = [

        {
          title:
            searchRegex,
        },

        {
          packageCode:
            searchRegex,
        },

        {
          destinations:
            searchRegex,
        },

        {
          tagline:
            searchRegex,
        },

        {
          shortDescription:
            searchRegex,
        },

        {
          description:
            searchRegex,
        },

        {
          highlights:
            searchRegex,
        },

        {
          inclusions:
            searchRegex,
        },

        {
          exclusions:
            searchRegex,
        },

        {
          importantInformation:
            searchRegex,
        },

        {
          "startLocation.name":
            searchRegex,
        },

        {
          "endLocation.name":
            searchRegex,
        },
      ];
    }


    // ============================================================
    // SORTING
    // ============================================================

    const allowedSortFields = [
      "title",
      "createdAt",
      "updatedAt",
      "sortOrder",

      "duration.days",
      "duration.nights",

      "rating.average",
      "rating.count",
    ];


    const safeSortBy =
      allowedSortFields.includes(
        sortBy
      )
        ? sortBy
        : "sortOrder";


    const safeSortOrder =
      sortOrder === "desc"
        ? -1
        : 1;


    // ============================================================
    // FETCH
    // ============================================================

    if (req.query.view === 'summary') {
      const [packages, total] = await Promise.all([
        Package.find(filter).select('title slug description shortDescription duration cities states destinations themes season packageType highlights heroImage rating seo isFeatured pricing currency updatedAt publishedAt')
          .populate('cities', 'name slug').populate('states', 'name slug')
          .populate('heroImage.mediaId', 'secureUrl url alt width height')
          .sort({ [safeSortBy]: safeSortOrder, _id: 1 }).skip(skip).limit(perPage).lean(),
        Package.countDocuments(filter),
      ]);
      return res.json({ data: { packages, pagination: { total, page: currentPage, limit: perPage, totalPages: Math.ceil(total / perPage) } } });
    }
    const [
      packages,
      total,
    ] = await Promise.all([

      Package.find(filter).select("-auditHistory -importKey -requestHash")

        .populate(
          "countries",
          "name slug code"
        )

        .populate(
          "states",
          "name slug code region"
        )

        .populate(
          "cities",
          "name slug"
        )

        .populate(
          "attractions",
          "name slug"
        )

        .populate(
          "activities",
          "name slug"
        )

        .populate(
          "startLocation.cityId",
          "name slug"
        )

        .populate(
          "endLocation.cityId",
          "name slug"
        )
        .populate(
          "itinerary.cityId",
          "name slug"
        )
        .populate({
          path: "itinerary.attractions",
          select: "name slug category rating heroImage shortDescription",
          populate: {
            path: "heroImage.mediaId",
            select: "name url secureUrl alt",
          },
        })
        .populate({
          path: "itinerary.activities",
          select: "name slug category duration rating heroImage shortDescription",
          populate: {
            path: "heroImage.mediaId",
            select: "name url secureUrl alt",
          },
        })
        .populate({
          path: "itinerary.hotel.hotelId",
          select: "name slug category starRating heroImage shortDescription address",
          populate: {
            path: "heroImage.mediaId",
            select: "name url secureUrl alt",
          },
        })
        .populate({
          path: "accommodation.hotelId",
          select: "name slug category starRating heroImage shortDescription address",
          populate: {
            path: "heroImage.mediaId",
            select: "name url secureUrl alt",
          },
        })
        .populate(
          "heroImage.mediaId",
          "name url secureUrl alt format width height"
        )
        .populate(
          "gallery.mediaId",
          "name url secureUrl alt format width height"
        )

        .sort({ [safeSortBy]: safeSortOrder, _id: 1 })

        .skip(skip)

        .limit(perPage)

        .lean(),

      Package.countDocuments(
        filter
      ),
    ]);


    // ============================================================
    // RESPONSE
    // ============================================================

    const totalPages =
      Math.ceil(
        total / perPage
      );


    return sendResponse(
      res,
      HTTP_STATUS_CODES.OK,
      RESPONSE_MESSAGES.PACKAGE.FETCHED,
      {
        packages,

        pagination: {
          total,

          page:
            currentPage,

          limit:
            perPage,

          totalPages,

          hasNextPage:
            currentPage <
            totalPages,

          hasPreviousPage:
            currentPage > 1,
        },
      }
    );

  } catch (error) {

    console.error(
      "Get Packages Error :",
      error
    );


    return sendError(
      res,
      HTTP_STATUS_CODES.INTERNAL_SERVER_ERROR,
      RESPONSE_MESSAGES.COMMON.INTERNAL_SERVER_ERROR
    );
  }
};


// ================================================================
// UPDATE PACKAGE
// ================================================================

const revisionFrom = (req) => {
  const raw = req.get('If-Match')?.replaceAll('"', '') ?? req.body?.expectedRevision;
  return raw === undefined ? undefined : Number(raw);
};
export const updatePackage = async (req, res, next) => {
  try {
    if (req.admin?.role === 'service' && !req.admin.serviceScopes.includes('package:publish')) req.body.status = 'draft';
    res.json({ message: 'Package updated', data: await updatePackageRecord(req.params.id, req.body, req.user.id, revisionFrom(req)) }); }
  catch (error) { next(error); }
};
export const updatePackageStatus = async (req, res, next) => {
  try {
    const { status, isActive } = req.body;
    if (status === undefined && isActive === undefined) throw fail('Explicit status or isActive is required');
    const data = {};
    if (status !== undefined) data.status = status;
    if (isActive !== undefined) { if (typeof isActive !== 'boolean') throw fail('isActive must be boolean'); data.isActive = isActive; }
    res.json({ message: 'Package status updated', data: await updatePackageRecord(req.params.id, data, req.user.id, revisionFrom(req)) });
  } catch (error) { next(error); }
};
export const deletePackage = async (req, res, next) => {
  try { res.json({ message: 'Package archived', data: await updatePackageRecord(req.params.id, { isActive: false, status: 'archived' }, req.user.id, revisionFrom(req)) }); }
  catch (error) { next(error); }
};
export const hardDeletePackage = (req, res) => res.status(405).json({ message: 'Permanent deletion is disabled. Archive the package to preserve history.' });
